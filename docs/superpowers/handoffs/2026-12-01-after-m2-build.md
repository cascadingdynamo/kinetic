# Handoff: after the milestone 2 build (2026-12-01)

## Where things stand
- Milestone 2 (app shell) is **built on branch `m2-app-shell`**. PR #5 into `main` (merge commit) is pending **owner check-in 3**; the owner leans towards merging after a short try. Merging makes release v0.2.0. Nothing is merged and no release is tagged. When released: archive the plan to `docs/archive/<version>/` per CLAUDE.md.
- Spec: `docs/superpowers/specs/2026-11-30-m2-app-shell-design.md`. Plan: `docs/superpowers/plans/2026-11-30-m2-app-shell.md`. How it works: `docs/guide/app-shell.md`. Decisions: 0004, 0005, 0006.
- To try it: `npm run desktop:dev`, or the "Kinetic (dev)" menu entry (runs the last build; rebuild first).
- Branch `video-formats` (on top of `m2-app-shell`, pushed, reviewed, not merged): named video formats in `packages/project/src/formats.ts` (`VIDEO_FORMATS`, `findFormat`, `aspectLabel`, `describeSize`), an odd-size export warning, the size in the status bar, phone safe areas only for 9:16 (reset in the store). Choosing a size in the app is left to the M3 Inspector (needs operations). After M2 merges, rebase it onto `main` and open its own PR.
- Full `npm run check` takes about 95 s (three consecutive green runs after the flaky-test fix).

## Check-in 2 agenda (owner, still open)
- Palette and accent retune (black+red felt "a bit edgy"). All colours are tokens in `apps/desktop/src/ui/look/tokens.css`; changing base tokens retunes everything.
- Drag preview sentence labels: replace with a visual (mini tab rows).
- Safe-area insets in `SafeArea.tsx`.
- Real 4K sharpness check.
- Amber warning colour (`--k-warn`).
- The tab menu's second step has no visible heading.
- Ghost overlaps the lower compass icons during a drag.

## Fixed in the final fix wave (after the whole-branch review)
- An unreadable settings file (no permission, a folder in its place, a `.bad` copy that can't be written) no longer stops the app: defaults for the session plus a notice; a failed save later gives one notice.
- An over-long recent-projects list is cut to 10 instead of resetting all settings.
- A UI renderer crash reloads the window with a toast, and the next launch shows the crash dialog even after a normal quit, until dismissed (`unseen-crash.json`).
- Preview-worker diagnostics are always labelled `worker` by main, so component code can't forge `ui` crash reports.
- Validation problems found only by the preview worker (schema, invalid props, unknown components, undecodable assets) now reach Problems, the status count and the title.

## Deferred minors (from the review ledger)
- **Settings:** save on close not awaited, no fsync; clampBounds test gaps; other out-of-range fields (e.g. `uiScale`) still reset all settings (per-field fallback not done).
- **Crash/diagnostics:** UI-forwarded messages not scrubbed of project content; marker lives in userData; second SIGTERM does not force-exit; no React error boundary per panel; some bridge calls lack a `.catch` + toast.
- **Preview/playback:** keyboard-focused dock tab swallows Space; sideways scroll leaves Fit; `--k-preview-pad` unused; `frame()` callers must close the bitmap; offscreen screenshots will not match export pixels; same-code `load()` while stuck re-arms the stall timer.
- **Layout/drag:** span to a non-root branch collapsed by removal returns null; `freshGroupId` ignores floating/popout groups; `removePanel` leaves empty tab groups; `window.__kineticLayout` and `__kineticPreview` exposed in prod; autosave drops changes under 300 ms before close; Ctrl+B Focus restore discards changes made in Focus; tab menu re-measures often; focus lost after a drop that rebuilds the dock; SNAP_MS duplicates a token; failed-applyChoice branch untested.
- **Commands/UI kit:** palette dialog shifts as results filter; menu and palette order differ; palette ARIA via DOM hacks; command errors only go to the console; low control-border contrast; 22 px small targets; toasts pause on hover only; no behaviour tests for Menu/Dialog/NumberField; colour guard test list incomplete; `--k-scrim` will not darken on a light theme.
- **Project/watching:** edits during initial load missed; renamed parent folder unnoticed; "showing last good" toast wrong when the project still renders; watch-failure budget refills on each flush; asset paths with `./` miss the watch filter; failed quiet reopen drops the project from Recent; second launch before handlers exist is lost.
- **Editor opening:** residual TOCTOU between realpath and spawn; no arrow-key navigation in Problems; raw px in `problems.css`.
- **Launcher:** the menu entry never rebuilds and silently fails if startup fails (Terminal=false); rebuild `dist` at the final HEAD before the owner launches.
- Full per-task lists: the controller's ledger and review files under `.superpowers/sdd/2026-11-30-m2-app-shell/` (gitignored).

## Owner decisions made this session
- One task at a time, no parallel worktrees.
- UI work loads the UI/design skills first, for both implementer and reviewer.
- A subagent builds; a separate reviewer checks.
- All colours are single-source tokens (no literals outside `tokens.css`, guarded by a test), built so a light theme is a base-token override. A light theme itself is a non-goal for now.
- Asset browser: high importance (get it right), not urgent; keep M4 timing.
- Agent permissions (Allowed / Ask first / Blocked per capability) come later, with M7 AI/MCP.

## Ideas inbox (GitHub issues with label `idea`)
- #2 puppet/rig animation, probably an extension; needs a plugin-system design talk after M3.
- #3 voice scripts: script as base project data plus a Script panel; TTS as a provider.
- #4 series: one series per project, shared identity, strong asset browser.

## Extensions investigation
Done on branch `ext-investigation` (never merge into M2): write-up `docs/superpowers/spikes/2026-12-01-extensions-investigation.md` (since copied onto the main line, so it outlives the branch). A "Project info" panel and command work behind a small API facade. Next steps: freeze a versioned `kineticApi` with contract tests, build Problems and the M3 Inspector through it, then a plugin format. Six open questions for the owner are in the write-up. Upload and scheduling are base features.

## Repo-config incident
In a worktree, the pre-commit hook leaked `GIT_DIR` into the docs test helpers, which damaged the shared `.git/config` (`core.bare=true`, junk user, junk commits pushed). The owner restored it. Fix (68c00ed): hooks and test helpers strip `GIT_*` from the environment, with a regression test. Never run git commands from hooks or scripts without stripping `GIT_*`. Before committing check `git config user.name` is `cascade` and `core.bare` is `false`.

## Machine facts
- Electron's Node is 24.22.3 (not the system Node).
- Offscreen windows are needed for automated input; hidden windows are needed for pixel checks (text renders differently offscreen).
- Recursive `fs.watch` works on Linux.
- Dockview's CSS is extracted at build time (rules nested in `@media` are missed).
- commitlint rejects body or footer lines over 100 characters; fix the message and retry.
