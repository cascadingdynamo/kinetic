# Docking polish (issues #87, #93, #94) Plan

**Goal:** Reorder tabs inside their own group by drag and by keyboard (#87); replace Dockview's overflow list of a narrow tab strip with our own button and kit Menu that opens fixed below the bar and holds only the hidden tabs (#93); give the window's outer span line a taller hit zone (#94).

**Branch:** `fix/docking-polish` from `origin/main` (c6ac920), worktree `kinetic-worktrees/docking-polish`. One PR: `Closes #87`, `Closes #93`, `Closes #94`. A patch release (`fix` commits).

**Look page:** https://claude.ai/artifact/L6kJdAAJhDiC29RYVuK2si. The owner, away overnight, agreed (2026-12-03) to build the marked picks and review later: keyboard option A ("In This Group…" first in Move step one) plus the Ctrl+Shift+Page Up/Page Down shortcuts; overflow option A (under the button, right edges lined up, names only).

**Rules:** subagent-driven: a fresh implementer per task, a fresh reviewer at its tier. Write the failing test first. Heavy jobs go through the machine lock; Electron only on the harness's private display. Design tokens only; load the design skills (interaction-design, frontend-design, accessibility-audit, ux-writing) for UI tasks. Conventional commits, no attribution lines.

### Task 1: reorder by drag and by the Move chooser (#87)
**Risk:** Medium. Shared layout infrastructure (drag hit-testing, the drop planner and the keyboard chooser); a wrong index silently puts tabs in the wrong place.
- Drag: a release over the tab's own strip at a different place is a tab drop, not "home". The index counts the strip's tabs without the dragged one (its own `mids` include it today); releasing where it already is stays the "home" cancel. The chip and the slide (`makeRoom`) are the cross-group ones; the lifted tab's own place stays dashed.
- Planner: `planTab` accepts the home group as a reorder (today `home.id === gid` returns null); `doDrop` does not treat it as emptying the group; the fast path is `moveTo({group, position: "center", index})`.
- Keyboard: `moveSteps` gets "In This Group…" first, only when the group has two or more tabs; its step two lists "First Tab" / "After <tab>" without the place the tab is in now. Hover previews with the chip as today. The tab menu shows the same entry.
- The parity test (menus reach exactly what the drag reaches) covers own-group slots.
- Persistence: the new order is saved and comes back after a relaunch (integration).

### Task 2: the outer span line's hit zone (#94)
**Risk:** Medium. Drag hit priority; a taller zone that steals hovers from nearby tracks breaks drops the owner already uses.
- Only the straight span line along the window's outer edge (dock edges) grows inward to a named token (mouse and touch sizes, in tokens.css, read by drag.ts); inner seams, strips and every other target keep their size. The drawn marks and the drop results do not change.
- Where the taller zone meets other tracks' bands, resolve the overlap explicitly (the line already being slid along keeps it; otherwise the nearer line wins) and test it, unit and at 1280×800 and 2259×1271.

### Task 3: the narrow strip's overflow button and list (#93)
**Risk:** Medium. Replaces Dockview behaviour in an a11y-critical control (keyboard and screen-reader access to hidden tabs); content shift is the owner's top dislike.
- Turn off Dockview's overflow list; compute which tabs fit whole; a tab is shown whole or not at all, and the active tab is always shown.
- A real button at the end of the strip (chevron + count badge, accessible name "N more tabs"; strings via the existing pattern), reachable by Tab; Enter/Down opens the kit Menu with `placement: "below"`, anchored at the button's right edge and the strip's bottom (never the mouse). Rows: hidden tabs' names in strip order; Enter shows the tab; Delete on a row closes that tab; Escape closes the list and returns focus.
- No content shift when the strip narrows, widens or the list opens: the button's place is kept.

### Task 4: shortcuts to move the shown tab (#87)
**Risk:** Low. Two commands on the existing Task 1 planner; isolated.
- `Move Tab Left` / `Move Tab Right` (Ctrl+Shift+Page Up / Page Down) move the focused group's shown tab one place; in the command palette, not the tab menu. Not reserved keys; check no conflict with existing shortcuts.

### Task 5: docs, roadmap, check, PR
**Risk:** Low. Text and runs.
- Update `docs/guide/app-shell.md` (docking section) and `docs/guide/look.md` (the new token); ROADMAP.md moves docking polish to Done with the release; `npm run check`; push; PR with Closes lines; the whole-branch review.
