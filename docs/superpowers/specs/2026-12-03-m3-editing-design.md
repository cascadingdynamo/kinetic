# M3 Editing: design

**Status:** draft, 2026-12-03. Waiting on the owner's answers to [Open questions](#open-questions-for-the-owner); everything else here is a builder call that the owner can overrule. The task plan comes after the answers.

**Reads with:** the approved scope [2026-12-03-m3-scope.md](2026-12-03-m3-scope.md) (the item list and the owner's decisions; not repeated here), the foundation spec [§7](2026-11-30-video-app-foundation-design.md#7-architecture) (§7.1 format rules, §7.4 operations and history, §7.5 outside edits, §7.6 panels), the settings spec [2026-12-01-settings-design.md](2026-12-01-settings-design.md) and [ADR 0009](../../decisions/0009-settings-registry.md) (the first operation, Ctrl+Z, byte-exact undo), [ADR 0007](../../decisions/0007-extension-api.md) (the extension API) and issue [#71](https://github.com/cascadingdynamo/kinetic/issues/71) (the Inspector).

**Builds on** the settings build (PR #110, v0.8.0): the operation registry (`packages/project/src/operations/`), `applyOperationToText` and the minimal JSON edit (`json-edit.ts`), the atomic, re-read-before-rename writer (`apps/desktop/src/main/project-write.ts`), the history with `ChangeBy` and byte-exact undo (`apps/desktop/src/ui/history.ts`) and kineticApi 0.4.0. M3 grows each of them; it replaces none.

## 1. Intent

**Goal (owner):** you can edit a video in the app by hand, and undo any change, whoever made it.

**Why:** Kinetic's purpose sentence (agreed 2026-12-01; see [the extension API handoff](../handoffs/2026-12-01-after-extension-api.md)) says everything on screen is a component with settings you adjust and animate by hand, and that neither code nor AI is ever required. Until M3 the only way to change a video is to edit files. M3 makes the app the place where a person edits, without making it the only place: AI and other editors keep working on the same files, and every change from any of them lands in one history.

**Who:** the owner first (a hobbyist making shorts, on Windows, Ubuntu-based or Arch-based Linux, mouse and keyboard, sometimes touch on the Deck), then people who don't want to depend on AI.

### Goals
- Every change in the app is an operation: validated, atomic, undoable, saved at once, with only its own bytes written.
- One history for all changes (you, AI, extension, outside file edit, code edit), with a History list.
- Timeline, Inspector, keyframes with easing presets, Preview handles and a Code panel cover everything a project can hold, so nothing needs a text editor.
- Old projects open and upgrade safely.

### Non-goals (in M3)
- The curve editor (#54 later), the MCP server, the new-project flow (#59, right after M3), markers and copy/paste of clips (#11 mentions them; nothing plans them), camera footage clips (#9, undecided), export ranges (#13).
- Real-time collaboration or merging two Kinetic windows on one project.

### Anti-goals (a failure even if it works)
- A save that reformats the user's `project.json` or loses an outside edit.
- An edit that can't be undone, or an undo that leaves the file different from before.
- The same value editable in two places (the Unity rule), or the same fact shown in two places (the owner's duplication guide).
- Content shifts while dragging, scrubbing, folding Inspector sections or when badges appear.
- A drag with no keyboard or typed twin.

## 2. Constraints

The hard rules in [CLAUDE.md](../../../CLAUDE.md#hard-rules) (integer frames, operations only, nothing silent, tests first) and its three layers. The owner's UI rules (badges, no shifts, no AI styling, copy tone, Space key rule) apply to every surface below. The owner tests on Windows by install, open and close only, so behaviour is proved by automated tests on all three platforms.

## 3. Approaches considered

**Where the truth lives while editing.**
1. *Main applies every change and the page waits for the file watcher* (today's pref path). Simple, but a drag would wait on disk and on the watcher: too slow for the Timeline.
2. *The page applies the operation to its store at once, main writes it, and main's answer confirms or rolls back* (chosen). Both run the same pure `applyOperation` from `packages/project`, so they can't disagree except when the file changed on disk, which main already detects.
3. *The page owns the document and writes the whole file.* Fast, but breaks "only the edited bytes" and the outside-edit safety. Rejected.

**Gestures.** Writing on every pointer move (hundreds of writes and entries per drag) vs previewing the gesture in memory and committing one batch at release (chosen; see §4.3).

**Code editor.** Monaco (heavy, VS Code-like) vs CodeMirror 6 (small, accessible, themable with our tokens; chosen) vs a plain textarea (not enough for "full editing").

## 4. Architecture: edits underneath

### 4.1 Operations

Every M3 edit is a registered operation in `packages/project/src/operations/` (one file each: schema, validate, apply, invert), as the settings build set up. Compound actions (ripple delete, a handle drag that moves and scales) are **batches** of these, applied atomically, never new ad-hoc writes.

| Area | Operations |
|---|---|
| Clips | `addClip`, `removeClip`, `moveClip` (time and/or track), `trimClip` (start or end), `splitClip`, `setClipMeta` (name, colour label, enabled: #56, #57), `setClipGroup` (#11) |
| Values | `setProp` (component props and `transform.*`, static value), `setKeyframe` (add or change one key: value, frame, easing), `removeKeyframe`, `setAnimated` (static ↔ keyframed) |
| Tracks | `addTrack`, `removeTrack`, `reorderTracks`, `setTrackMeta` (name, locked, hidden, muted: #55) |
| Modifiers | `addModifier`, `removeModifier`, `moveModifier`, `setModifierEnabled` (#71); their values go through `setProp` with a modifier path |
| Project | `addAsset`, `removeAsset`, `updateSettings` (#107), `setProjectPref` (exists), `muteCheck` / `unmuteCheck` (#15) |
| Internal | `replaceDocument`: only for outside edits and snapshot restores (§4.3, §11); never offered to agents or extensions |

Rules the operations enforce (today checks only report them): no overlap on a track, track order is layer order, stable ids for tracks, clips, assets, modifiers **and keyframes** (new in format v2), integer frames ≥ 0. Keyframe rules from §7.1 live in the operations: `moveClip` moves every key of the clip by the same delta; `trimClip` never moves keys (keys outside the clip stay and keep shaping the motion at the edge); `splitClip` gives each half its keys and adds a key at the cut with the value the engine resolves there, so motion is seamless.

**Operations know the components.** `setProp` accepts only a prop the clip's component declares, with a value its schema accepts; this is the firm half of the AI-uses-props rule (§13). Main doesn't build components today ("unknown-component" is left to the render worker), so operations get a context: `validate(doc, payload, ctx)` with `ctx.components`, the prop schemas the render host publishes to main after each successful compile. The CLI's `apply` gets the same table from its render worker. Without a table (components failed to compile), `setProp` on that component is refused with a plain reason; everything else still works.

**Docs.** `docs/generated/operations.md` is generated from the registry (schema, what it refuses, its inverse), like the CLI doc.

### 4.2 Saving: every edit, only its bytes

Every committed history entry is written at once through `project-write.ts` (temp file, flush, re-read before rename, retry while busy). No timer. Two growths:

- **Arrays.** `json-edit.ts` edits object members only. M3 adds array edits: insert, remove and replace an element, written in the style learned from the file. `applyOperationToText`'s diff matches array elements **by `id`** (tracks, clips, keyframes, assets, modifiers), so moving one clip rewrites that clip's member values, not its track's whole array. Arrays without ids, and changes past the per-object limit, are replaced whole, as today.
- **Disk errors** (#17's storage half for the project): ENOSPC, EACCES, EROFS, EBUSY and a vanished folder map to plain toasts with the code in Output; the edit stays in the page's store, marked unsaved (a badge on the status bar), and is retried on the next edit or by a Retry command. Nothing is lost while the app is open.

### 4.3 One history

`history.ts` grows from a stack of single calls into entries:

```
Entry = { calls: OperationCall[], inverse: OperationCall[], by: ChangeBy, label: StringKey,
          target: "project" | { file: string }, exact?: { before, after }, at: time }
ChangeBy = "you" | "ai" | `extension:${owner}` | "outside"
```

- **Gestures coalesce.** A drag, a handle move or a slider scrub runs in memory: the store shows `apply(doc, batch)` on each move without writing; pointer-up commits one entry and one write. Esc or a lost pointer cancels with nothing written. Repeated key nudges and typed steps on the same target within 1 s merge into the previous entry (its first inverse and `exact.before`, the latest `exact.after`), and still write each time.
- **Optimistic store, one authority.** The page applies the batch to its store at once (approach 2), main writes; a refusal rolls the store back and shows the toast. The **payload filter** moves from prefs to all project data: any payload read before the newest answered write is dropped (the race in settings spec Addendum 2).
- **Outside edits.** A change on disk that isn't one of the app's own writes (the write counter and the `after` hash tell them apart) is parsed and validated. Valid: it becomes one entry `by: "outside"` whose inverse is `replaceDocument(old)`, written through the same minimal diff, so undo restores the previous bytes exactly while the file is still as the edit left it. Invalid: the existing error banner, last good state keeps rendering, no entry.
- **Code files** are entries too (`target: { file }`, text before and after, byte-exact), from the Code panel and from outside editors (AI writing a component lands here). One Ctrl+Z order across project and code.
- **History list:** a small panel (registry) listing entries newest first, each an icon for its source (you, AI, extension, outside, code) and its label; clicking an entry undoes back to it (one batch of undos). Sources are icons with the words in the tooltip, per the badge rule.
- **Crash reports** get the last 50 entries as type, ids and source, never values (`recordOperation`).
- History still lasts one session (§7.4); snapshots cover across sessions.

### 4.4 Format v2 and the first migration

All new project data lands in **one** format bump, defined before any UI uses it, so old app versions refuse v2 files instead of silently dropping a disabled clip or a hidden track:

- keyframes gain `id`; clips gain optional `name`, `label` (a named colour from a fixed list of theme tokens), `enabled`, `group`, `modifiers[]` (`{ id, type, enabled, props }`); tracks gain optional `locked`, `hidden`, `muted`; the project gains optional `checks.muted[]` (`{ check, clip, reason }`, #15); `select` and `asset` props may be keyframed (discrete, #2).
- `migrate.ts` turns v1 into v2 (adds keyframe ids, bumps `schemaVersion`). The migration is expressed as minimal edits, so an upgraded file keeps the user's formatting.
- **Backup first:** before the first upgraded write, the file is copied to `project.json.backup` (never overwritten if it exists: `project.json.backup.1`, …, as settings backups are numbered).
- When the upgrade is written is an [open question](#open-questions-for-the-owner) (recommended: on the first change, not on open).
- Tests: every sample in `examples/` frozen as a v1 fixture, plus hand-formatted odd v1 files (CRLF, tabs, BOM, one line, unknown keys); each must migrate, validate, render the same frames and keep every untouched byte.
- A file newer than the app opens read-only with a warning (§7.1).

### 4.5 Snapshots

`<project>/.kinetic/snapshots/<time>/` holds `project.json` and `components/` (text only, no assets). One is taken when a project opens and at most one every 10 minutes while edits happen, plus one before a snapshot restore and before a migration write; the newest 30 are kept (a `project-local` setting, ADR 0009). They are protection against mistakes, not saving (saving is every edit). Browsing and restoring is #61 (§11).

### 4.6 `apply` CLI

`kinetic apply <project> <ops.json>` runs a batch through the same operations and the same text writer, atomic, and prints each refusal with its path. With the app open, the app sees it as an outside edit: one entry, undoable.

## 5. Selection

A store slice, not project data: `{ clips: id[], keyframes: id[], track?: id }` plus the focused value (for keyframe jumps). The Timeline, Preview handles, Inspector, Live Checks ("selected clip only", grace period) and the extension API read it. Selection changes are not history entries. A removed id drops out of the selection.

## 6. Timeline

A panel (registry) with a track header column and a time area.

- **Clips** show their name (fixed-width label with ellipsis, full name in tooltip), their colour label as a quiet tint of the clip body (never a side stripe), disabled clips hatched and dimmed (#56), audio clips their waveform (#58: decoded with the Web Audio API in the page, peaks cached in `.kinetic/cache/`; no M4 work needed for formats Chromium decodes).
- **Track header:** name label plus lock, hide, mute icon toggles and solo (#55). Lock blocks every operation on the track's clips (refused with a reason, the toggle shown as the cause). Hide and mute are honoured by Preview **and** export. Solo is a preview aid only: project-local, not exported. The header is the one place these are edited; tracks have no Inspector section.
- **Edits:** move (drag body, also across tracks), trim (drag edges, large grab areas), split at the playhead (S), delete (Delete), snapping to frames, clip edges, keyframes and the playhead, with a magnet toggle (#11). Overlaps are refused by the operation; the drag shows the nearest legal spot instead of letting go into a refusal.
- **#11:** ripple is commands, not a mode (ripple delete, ripple trim with a modifier key); groups move and select together (`setClipGroup`). Both pending the owner's answer.
- **Keyframes:** each clip row shows diamonds for its keys; a clip can expand into one lane per animated value. Diamond shape shows the easing (§8).
- **Ruler:** the kit `Scrubber` (shared with the Preview's scrub bar) with in/out handles (#46, I and O; the range is project-local, Preview plays or loops it).
- **Navigation:** the kit `Viewport` (shared with the Preview's zoom): two-finger scroll pans, pinch and Ctrl+wheel zoom around the pointer, keys zoom to fit and to the playhead.
- **Non-drag twins:** keys nudge the selected clips by 1 frame (10 with Shift), trim to the playhead, move to the next or previous track; every value is typeable in the Inspector. #51 (next or previous edit point) and #52 (next or previous keyframe) are commands. Keys are chosen in the plan from the free set (ADR 0005); ←/→ stay frame step.
- **No shifts:** the header column has a fixed width, lanes keep their height when a badge or toggle changes, expanding a clip's lanes pushes only content below it and keeps the clicked row in place.
- DOM rendering with windowing for off-screen clips (accessible, testable); the plan may move dense keyframe lanes to canvas if the performance budget (§14) fails.

## 7. Inspector (#71)

One panel for whatever is selected, generated from data:

1. **Clip** section: name, colour label, enabled (the section's own on/off box is `enabled`), start and length in frames.
2. **Transform:** x, y, scale, rotation, opacity, anchor (nested Position / Scale / Rotation).
3. **The component's props**, titled by the component, generated from its prop schema: numbers through the upgraded `InlineNumber` (decimals, units, step, drag-to-scrub, `disabled`, stable width: #71's comment), colours, choices, text, assets, lists and objects as nested sections.
4. **Modifiers**, in order, each with on/off and a menu (reset, remove, move up or down), then **Add modifier** with search; extension sections appear in the same list.

- **One place to edit each thing (Unity rule):** the Inspector edits only declared props; values inside code are never offered. Code declares, the Inspector edits, the Timeline edits time.
- **Keyframe control** on every animatable field: a diamond button. Off: the value is static. Click: the value becomes animated with a key at the playhead. Filled when a key sits at the playhead, hollow between keys; arrows beside it jump to the previous or next key (#52). Changing an animated value at a frame without a key adds one (recommended; an [open question](#open-questions-for-the-owner)).
- **Folding:** every header folds; Alt+click folds all; fold state is remembered per kind of section (app state, not project). Folded headers show badges (has keys, has warnings, off). The clicked header stays where it is; content below closes up (scroll anchored to the header).
- **Several clips selected:** fields they share show the common value or a mixed mark; an edit applies to all as one entry.
- **Nothing selected:** an empty state (no project section; see the Video settings question).
- **Live Checks at the field:** a field with a finding shows a badge; the words stay in the tooltip and Live Checks.

## 8. Keyframes and easing presets (#54, #2)

- Right-click a diamond (or its menu key): Linear, Ease in, Ease out, Ease in and out, Hold, plus a submenu with the rest of the named list; a cubic-bezier key shows "Custom" (editable later with the curve editor). The presets map to the cubic curves already in `packages/engine/src/easing.ts`. Easing belongs to the segment leaving the key (as stored today).
- Diamond shapes by easing: linear diamond, eased hourglass, hold square; same tokens in Timeline and Inspector.
- Keys move by drag in lanes (frame-snapped) or by typing the frame in the key's menu; several selected keys move together.
- **Discrete keys (#2):** `select` and `asset` props become animatable with hold-then-jump resolution (the engine supports it); validation accepts keyframed choice and asset values. Their diamonds are always hold squares.

## 9. Preview handles

For the selected visual clip the Preview draws an overlay (never part of the rendered frame): drag inside to move, corner handles to scale (uniform; the transform has one scale), a handle above to rotate (Shift snaps 15°), and the anchor point to drag with Alt. Each drag is one gesture and one entry; on an animated value it adds or changes the key at the playhead, as the Inspector does.

- **Bounds:** a component may declare `bounds(props)` (its content size); built-ins do. Without it, the handles are a compact move, rotate and scale gizmo at the anchor (recommended; an [open question](#open-questions-for-the-owner)).
- Twins: the Inspector fields; with the Preview focused, Alt+arrows nudge position (frame step keeps ←/→).
- Locked tracks and disabled clips show no handles.

## 10. Code panel

Full editing of `components/**` (and `components/lib/`) with CodeMirror 6: TypeScript highlighting, search, multi-cursor, the kit's tokens. `project.json` is not editable here (owner).

- **Which file:** the selected clip's component, unless the panel has focus or unsaved typing; a file list switches files and can create, rename and delete component files (each one history entry).
- **Saving and history:** typed text is written after a short pause and when focus leaves (the exact trigger is an [open question](#open-questions-for-the-owner)); each write is one code entry in the shared history. While the panel has focus, Ctrl+Z is the editor's own fine-grained undo (like any text field); elsewhere Ctrl+Z steps through the shared history, and an undo that changes an open file updates the editor in place, cursor kept.
- **Errors at the line:** esbuild errors and render errors with a location show in the gutter and in Live Checks; the last good build keeps rendering (§7.5). #15's grace period keeps errors about the line being typed quiet until the pause.
- **Another editor at the same time:** a change on disk to the open file with no unsaved typing reloads in place (an outside entry). With unsaved typing, the plan follows the owner's answer (recommended: merge if they touched different lines; otherwise keep the other editor's version and keep your typing one Undo away, with a notice).
- "Open in editor" (the existing editor command) stays.

## 11. The optional items not covered above

- **#15 Live Checks:** filters by severity, kind and "selected clip only" (view state); mute a check per clip with a reason (`muteCheck`, saved in `project.json` so agents respect it); the grace period: findings about the clip or value being edited are counted but not raised as new until the gesture ends or 1.5 s pass; agents always get the full list.
- **#61 Snapshots:** a Snapshots dialog lists them by time (badges for how many edits since the previous one), previews the frame at the playhead from a snapshot, and Restore is one entry (`replaceDocument` plus code file entries), so a restore is undoable. After a crash there is little to restore (every edit was saved), so the crash dialog offers the snapshot list only when the project fails to open.
- **#107 Video settings:** `updateSettings` makes the Video rows ordinary registry rows (size, fps, duration, background), lock badge gone, rows in place.

## 12. Extension API 0.5.0

Additive, so a minor bump (0.4.0 → 0.5.0, `npm run api:snapshot`):

- `api.project.applyOperations(calls, { label })`: one atomic batch through the same registry and history, recorded as `extension:<owner>`; resolves with the result or rejects with the refusal. `replaceDocument` is not reachable. This is #16 item 4: extensions change the project only through operations.
- `api.project.get()` returns the typed project (`ProjectSnapshot` grows clips with props, transform, keys and modifiers; frozen).
- `api.selection.get()` / `subscribe()`.
- `api.registerInspectorSection({ id, title, appliesTo(selection), component })`: a section in the stack, built from kit parts, writing through `applyOperations`; it folds, badges and orders like built-in sections.
- The built-in Inspector itself is an in-tree extension on this API (scope item), which proves the door.

## 13. AI uses props: the firm rule and the hint

- **Firm:** values change only through operations, and `setProp` refuses props the component doesn't declare (§4.1); the refusal says to add the prop to the component first. The generated operation doc and the project's agent docs state the workflow.
- **Hint:** a Live Checks source flags literals in `draw` that look like settings (colours, text, numbers other than 0, 1, 2, -1 and simple fractions) with "make it a prop" as a suggestion-level finding (a new severity, filterable through #15). Light on purpose; tuned with real agent use (owner: test and iterate).

## 14. Testing

- **Operations:** each one tested for apply, refuse and undo (undo gives the original); property tests run random sequences on the sample projects, undo everything and require **byte-identical** text; coalesced gestures undo in one step.
- **Text edits:** fuzz `json-edit` array edits over many formats (indent, CRLF, one line, BOM) and require every untouched byte to stay.
- **Migration:** the v1 fixtures of §4.4, rendered frames equal before and after.
- **Outside edits and races:** a write and an outside edit interleaved under load (`test:integration:stress`); our own write never becomes an outside entry; a stale payload never overwrites.
- **End to end** (Playwright, at 3840×2160 scaled and 1280×800, on all three CI platforms): drag a clip → file changed → undo restores the bytes; Inspector edit → Preview updates; handle drag → one entry; Code panel edit → recompile → undo; an outside edit → one entry; a refused edit on a read-only file → toast, nothing lost; Space and keyboard-focus rules on every new control.
- **Budgets:** a 500-clip project: an operation applied in the store under 16 ms, written by main under 50 ms; a Timeline drag holds 60 fps on the Deck.
- Kit snapshots for every new kit part; look guards on every new panel.

## 15. Risks

| Risk | Mitigation |
|---|---|
| A save damages a user's `project.json` | The text self-check (the written text must parse to exactly the operation's result) stays on every write; byte-identical property tests; ships early and alone. |
| The migration loses data | Backup first; numbered backups; fixture tests; ships alone, first. |
| Our own write seen as an outside edit, or an outside edit lost | Write counter plus `after` hash; the re-read before rename; stress tests. |
| Main can't validate props without component schemas | The render host publishes the schema table; a missing table refuses only `setProp` on that component. |
| Two undo stacks confuse in the Code panel | Same model as text fields everywhere; e2e tests for focus in and out. |
| Many parallel streams conflict in shared files (strings `en.ts`, `defaults.ts`, the store) | Each stream adds its own blocks; the plan names the shared files per task; merge main often. |
| Timeline performance at scale | Windowing; budgets tested in CI; canvas lanes as a fallback. |
| M3 is several times the settings build (~28 h for 21 tasks) | Small releases (§16), streams in parallel, the extras last. |

## 16. Dependency map

### What blocks what

```
F  format v2 + migration + backup ─┐
                                   ├─> O  operations + array edits + history v2 + payload filter
K  kit: InlineNumber, Scrubber,    │      + outside entries + snapshots + apply CLI + #107
   Viewport, colour/choice fields  │         │
E  engine: flags, modifiers,       │         ├─> S  selection slice
   discrete keys, bounds ──────────┘         │      │
C0 CodeMirror spike (throwaway) ─────────────┼──────┼─> C  Code panel  (needs O's code entries)
                                             │      ├─> T  Timeline core (needs K, S)
                                             │      │     └─> T+ timeline extras #11 #46 #51 #55 #56 #57 #58
                                             │      ├─> I  Inspector + API 0.5.0 (needs K, S)
                                             │      │     ├─> H  Preview handles (needs E bounds)
                                             │      │     └─> Y  keyframes UI + easing + #52 + #2 (needs T diamonds)
                                             │      └─> L  Live Checks #15 + literal hint
                                             └─> R  #61 snapshots browse and restore
```

- **F before O:** operations write the v2 shapes; writing v1 shapes first would mean a second migration.
- **O before every panel:** hard rule 2: no panel edits outside operations.
- **S before T, I, H, L:** all four read the same selection; one slice, built once.
- **K and E before T, I, H:** the panels are built from kit parts and render engine fields.
- **I before Y and H:** the keyframe control and handles share the Inspector's "change an animated value" path.
- **T before Y:** diamonds live in Timeline lanes.

### Side by side (one editor per worktree)

| Window | Worktrees running at once | Why they don't collide |
|---|---|---|
| 1 | F, K, E, C0 | `packages/project` schema and migrate / `look/kit` / `packages/engine` / a throwaway folder |
| 2 | O (alone in `project` and `history.ts`), K and E finishing | O owns the write path; nothing else touches it |
| 3 | T, I, C, after O and S merge | separate panel folders; shared `en.ts` and `defaults.ts` blocks per stream |
| 4 | T+, H, Y (after I), L, R | different panels and checks; Y waits for T and I |

A stage waits only where an arrow says so; anything else starts as soon as a worktree is free and the machine's heavy-job lock allows ([parallel-work](../../guide/parallel-work.md)).

### Proposed releases

Ordered; the count is not a promise. Each line: what ships, and why it is grouped this way.

1. **Format v2 and safe upgrade** (F, plus E's flags so the app renders v2): it rewrites users' files, so it ships first and alone, with nothing else to blame if it misbehaves.
2. **Kit parts** (K, the Preview's scrub bar and zoom moved onto them): visible but touches no user file; shipping it early lets the owner judge the new controls before panels are built from them.
3. **Edits underneath** (O, S, apply CLI, History list, editable Video settings #107): the second change to how files are written, alone; #107 rides along because it is the smallest visible proof that the new write path works.
4. **Code panel** (C): writes users' component files, so alone; independent of the Timeline, so it can ship as soon as it's done.
5. **Timeline** (T): the biggest new surface; alone so review stays focused on editing feel.
6. **Inspector and extension API 0.5.0** (I): one surface plus the API change it is built on; an API bump goes out with its first user.
7. **Keyframes, easing and Preview handles** (Y, H): both are "animate a value by hand" and share one code path; reviewed together.
8. **Timeline extras** (T+): small, low-risk items in one area; batched to save review and CI rounds.
9. **Live Checks filters and the props hint** (L): view and checks only, no file risk; batched.
10. **Snapshots browse and restore** (R, #61): restore rewrites project and code files, so alone.

## Open questions for the owner

Only things the scope didn't decide. Each has a recommendation; any answer works with the design.

1. **When does an old project get upgraded to the new format?**
   - **Recommended: the first time you change something.** Opening an old project to look at it leaves the file alone; the backup is made just before the first change.
   - When you open it (the backup is made then, even if you only look).
   - Ask each time with a small prompt.

2. **When does the Code panel save what you type?**
   - **Recommended: after you stop typing for about half a second, and when you click away.** Each save is one Undo step and the preview updates.
   - On every keystroke (the preview rebuilds constantly; Undo steps are tiny).
   - Only when you press Ctrl+S (the rest of the app saves on its own, so this would be the one exception).

3. **You are typing in the Code panel and another program (an AI or your text editor) changes the same file. What happens?**
   - **Recommended: if you changed different lines, both are kept. If you changed the same lines, the other program's version stays and your typing is one Undo away, with a notice saying so.**
   - Your typing always wins; the other program's change is one Undo away.
   - Kinetic stops and shows both versions side by side for you to pick.

4. **Where do the video settings (size, fps, length, background) live?** The Inspector could show them when nothing is selected, but the Settings dialog's Project tab already lists them, and the same thing in two places is what you dislike.
   - **Recommended: Settings dialog only** (rows become editable as planned in #107); with nothing selected the Inspector shows an empty state.
   - Inspector only, when nothing is selected; the rows leave the Settings dialog.
   - Both.

5. **Ripple and magnet on the Timeline (#11).**
   - **Recommended: a magnet button that turns snapping on and off (on by default), and ripple as separate commands** (for example "delete and close the gap"), so there is no ripple mode to forget about.
   - A ripple mode button: while on, every delete and trim closes gaps.
   - A main track that always closes gaps (like CapCut), other tracks free.

6. **"Linked audio" and groups (#11).** Kinetic has no camera clips yet, so audio isn't attached to any video by itself.
   - **Recommended: groups only.** Select clips and group them; they then select and move together. Linking audio to a visual clip is just a group of two.
   - Groups, plus a separate "link" that also trims together.
   - Neither until camera footage (#9) is decided.

7. **Which modifiers (stackable effects in the Inspector's Add modifier list) ship in M3?**
   - **Recommended: two, Shadow and Blur**, enough to prove the list, the on/off boxes and the order; more come as plugins or later.
   - None: the list and its door for plugins only.
   - A bigger set: Shadow, Blur, Glow, Colour adjust.

8. **When a value is animated and you change it at a frame with no keyframe, what happens?**
   - **Recommended: a keyframe is added there** (After Effects and Premiere work this way).
   - Nothing changes until you press the keyframe button first (Blender's default).
   - The nearest keyframe changes.

9. **Handles on the Preview for a component that doesn't say how big it is.**
   - **Recommended: a small move, rotate and scale handle at its anchor point**, and a full box around components that do say their size (all built-ins will).
   - A box around the whole video frame.
   - No handles until the component says its size.

10. **Lock, hide and mute on tracks (#55): saved with the project?**
    - **Recommended: lock, hide and mute are saved in the project (an AI sees them too, and export leaves out hidden and muted tracks); solo is only for previewing, not saved and not exported.**
    - All four only for previewing; export always includes everything.
    - All four saved, solo also changes the export.

