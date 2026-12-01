# Handoff: after the extension API PR (2026-12-01)

Read this first. The `m3-prep` PR is built and **ready for its final review**. Nothing is merged; `main` holds releases only.

## What shipped in `m3-prep`
- **Extension API 0.1.0** (`apps/desktop/src/ui/extension-api/index.ts`, host in `host.ts`), contract tests, two arch rules, and the first in-tree extension (`check-count`). Decision: `docs/decisions/0007-extension-api.md`.
- **Live Checks** (was "Problems" in the UI); code and API say "checks".
- **Output panel** with a per-run log for agents and crash reports.
- **Crash reports** name the OS in words, with "Include system info" and "Include output log" checkboxes.
- **Deferred minors closed:** command errors, panel error boundary, focus after a drop, no empty groups, test handles off in production, launcher rebuild and failure dialog.

## Before the PR opens
Whole-branch review on the most capable model, then the full `npm run check` at the final HEAD, push, one PR, and a short review summary as an artifact. Never merge without the owner's approval.

Points for the reviewer:
- A failed open from the start screen shows only the status-bar notice. It should show inline on the start screen, not as a toast.
- Permission errors on the user's folder take the app-issue route. They should probably count as project errors.
- Focus drops to the body after a panel's "Try again".
- Two load-flaky integration tests: app-layout "0-6 px" and app-commands "clears 1 new error". Fix them first; PR CI must be green.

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
   - Also: a visible focus ring on a focused tab (WCAG 2.4.7), and the safe-zones port (point-based model per device, worst case by default, adjustable, ready for user-made zones #8).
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
