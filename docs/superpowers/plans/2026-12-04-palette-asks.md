# The Palette Asks In Place: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Command Palette lists every entry as a menu-style row, says what Enter does, and asks for an app value (Go to Frame…) in its own sheet instead of a second overlay; its top never moves.

**Architecture:** A palette core in `apps/desktop/src/ui/palette/` (entry model, provider registry, search, stages) fed by providers that each area registers beside its commands. Rows are one kit component drawn from `PaletteEntry` data. Value kinds gain a `scope`; `requestValue` routes app-scope asks into the palette's ask stage, which replaces the quick box overlay.

**Tech Stack:** Electron, React, TypeScript, Vitest (unit + real-window integration).

**Spec:** `docs/superpowers/specs/2026-12-04-palette-asks-design.md` (read it whole; its matrix is the row contract). Reference prototype: `/home/deck/Desktop/Claude/video-app/.superpowers/sdd/palette-asks/look.html` (open it as a file, read its CSS and script; no browser needed).

## Global Constraints

- Owner picks are acceptance tests: each kit or look task quotes them verbatim in its tests' names or comments.
- No content shifts: the sheet is an overlay; the field's top never moves across stages, queries or window resizes; reserved lines (hint/error, action line) keep their height.
- No AI-default styling (no accent stripes, glows, gradient fills, everything-a-pill). Design tokens only; new sizes are tokens in `apps/desktop/src/ui/look/tokens.css` with a one-line comment. The title fade is a mask whose gradient is a token there.
- Kit components are styled only in `apps/desktop/src/ui/look/kit.css`; `palette.css` sets only placement on kit pieces.
- "Nothing in the palette ever shows a restart badge or restart wording."
- "Closed panels stay closed: commands never reopen a panel." (Show {panel} is the user's own request and stays.)
- Every UI word is a key in an area file of `apps/desktop/src/shared/strings/en/` with slot and translator note, passing the copy lint; a key with placeholders that `apps/desktop/test/fixtures/locales/xx.json` holds keeps the same placeholders there. An area file stays under 400 lines (`strings-split.test.ts`): put new palette keys in a new area file `palette.ts` (listed in `en/index.ts` `areas`) when `menus.ts` would pass it.
- Integration tests drive input only with the harness `press` and `typeText` (`apps/desktop/test/integration/app-harness.ts`) and wait with `app.waitFor(js)` or `const done = app.expectChange(js); press(...); await done;`. Never read the page right after input (#149); never sleep.
- Load the design skills (interaction-design, frontend-design, accessibility-audit, ux-writing) for every task that draws UI or writes words.
- `npm run check:fast` before each commit (the hook runs it); full `npm run check` after Tasks 3, 6, 9 and 11. Heavy runs take turns through the lock (`docs/guide/parallel-work.md`).
- Commit messages `type(scope): summary`, no attribution trailers. Code changes in `apps/desktop` need a doc change in the same PR or a `Docs: unaffected — <reason>` trailer; Task 11 carries the docs.

## Review Focus

1. **An agent's `requestValue` while the palette is open in its list stage** (not the palette's run): it must follow resolution steps 2–4 (home in place if on screen, else replace the list with the ask stage), never stack a second sheet. Test in Task 6.
2. **The window shrinks under an open ask stage or a full list** (a tiling window manager, a portrait rotation): the field's top stays, the list shrinks to at least one row, the sheet stays inside the window. Test in Task 5.
3. **An entry's command unregisters while it is highlighted** (a recent project list rebuilt, an extension stopped): the highlight clamps to a live row, the action line follows it, Enter never runs a missing id. Test in Task 1.
4. **The asked value goes away mid-ask** (project closed while "Go to Frame" is open from the palette): the palette closes and nothing applies; Back is not left pointing at a stale list. Test in Task 7.
5. **A setting's value changes while its row is shown** (Interface Size via its shortcut later, an import): the dim value updates in place without moving the title or keys; a text setting never shows. Test in Task 2.

---

### Task 1: Palette entries, providers and the commands provider

**Risk:** Medium. Swaps what the palette renders from commands to entries; every row must survive the move with no visible change yet.

**Files:**
- Create: `apps/desktop/src/ui/palette/entries.ts` (model, registry, search), `apps/desktop/src/ui/palette/commands-provider.ts`
- Move: `apps/desktop/src/ui/commands/Palette.tsx` → `apps/desktop/src/ui/palette/Palette.tsx`; the palette rules of `apps/desktop/src/ui/commands/commands.css` → `apps/desktop/src/ui/palette/palette.css` (the shortcut list's stay). Update the opt-outs that name `commands/Palette.tsx` (`apps/desktop/test/unit/look-kit.test.ts`, `look-css-entry.test.ts`, `strings-literals.test.ts`) and the import in `apps/desktop/src/ui/shell/App.tsx`.
- Modify: `apps/desktop/src/ui/commands/registry.ts` (`Command` gains `palette?: false`, `opens?: true`, `does?: Text<"description">` getter, `asks?: string`; the last is read from Task 6), `apps/desktop/src/ui/commands/defaults.ts` (register the commands provider)
- Test: `apps/desktop/test/unit/palette-entries.test.ts` (new), `apps/desktop/test/integration/app-palette.test.ts`

**Interfaces:**
- Produces (`palette/entries.ts`):
  - `type EntryKind = "command" | "setting" | "panel" | "layout" | "project"` (`"template"` with #146).
  - `type EntryIcon = "setting" | "panel" | "layout" | "folder"`.
  - `interface PaletteEntry { id: string; kind: EntryKind; title: UiText<"menu">; section: UiText<"menu"> | UiText<"title">; sectionOrder: number; gutter: { check: boolean } | { icon: EntryIcon } | null; value?: string; source?: string; opens: boolean; asks: boolean; shortcut?: string; altShortcuts?: readonly string[]; does(): Text<"description">; unavailable?: Text<"description">; tip?: Text<"tooltip">; commandId?: string; run(via: "palette"): void }` — `gutter: { check }` only for entries Enter toggles or chooses; `{ check: false }` draws nothing but keeps `aria-checked="false"`.
  - `interface PaletteProvider { id: string; entries(): readonly PaletteEntry[]; subscribe(cb: () => void): () => void; claims?(commandId: string): boolean }`.
  - `registerPaletteProvider(p: PaletteProvider): () => void` (duplicate id throws), `listEntries(): PaletteEntry[]`, `searchEntries(query: string): PaletteEntry[]` (today's `fuzzyScore` on `title`; empty query: `sectionOrder`, then title, as `searchCommands` sorts today), `subscribeEntries`, `getEntriesVersion` (for `useSyncExternalStore`).
- Produces (`commands-provider.ts`): `registerCommandEntries(): () => void` — one entry per available command (`isAvailable`), skipping `palette: false` and ids any other provider `claims`; `gutter: { check }` from `checked`; `section`/`sectionOrder` from `groupName(category)` and `CATEGORY_ORDER`; `run` = `runCommand(id)`; `source` = the extension's name for a command registered through `registerExtensionCommand` (the host in `apps/desktop/src/ui/extension-api/host.ts` passes it as a new `Command.source?: string`; built-ins have none); `does` = the command's `does`, else `t("palette.does.run", { command })` ("Runs {command}"). Subscribes to commands and to every other provider (claims change).

- [ ] **Step 1: Failing unit tests** in `palette-entries.test.ts`: a provider's entries are listed and leave on unregister; a duplicate provider id throws; a provider claiming `window.show.*` hides those commands from the commands provider; `palette: false` hides a command; `searchEntries("")` orders by section then title; `searchEntries("loop")` puts "Loop Playback" first; a `checked` command gives `gutter: { check: true }`; an entry's `does()` falls back to "Runs {command}"; a command registered with `source: "Check Count"` carries it as the entry's `source`.
- [ ] **Step 2: Failing integration test** in `app-palette.test.ts`: "a row whose command unregisters while highlighted: the highlight moves to a live row and Enter runs that row" (Review Focus 3): open the palette, register a command from the test (`app.ui(...)` through the test hooks, as `app-values.test.ts` defines its kinds), type its title so it is highlighted, unregister it, `await app.waitFor(<active title is another row>)`, then `press(app, "Enter")` and wait for that row's effect.
- [ ] **Step 3: Run** `npx vitest run apps/desktop/test/unit/palette-entries.test.ts` and `npm run test:integration -- app-palette` → the new tests fail.
- [ ] **Step 4: Implement** the model, registry and commands provider; `Palette.tsx` renders `searchEntries` with today's row markup (the look changes in Task 4). Add `palette.does.run` to the strings (slot `description`, note: "Command palette, the line under the list: what Enter does on a command that has no words of its own (an extension's); {command} is its name.").
- [ ] **Step 5: Run** both commands → pass; `npm run check:fast` green.
- [ ] **Step 6: Commit** `feat(palette): entries from providers`.

### Task 2: Today's sources become providers

**Risk:** Medium. Five areas change how their entries present; a wrong claim hides or doubles rows.

**Files:**
- Modify: `apps/desktop/src/ui/settings/palette.ts` (keep the `settings.open.*` commands; add `registerSettingEntries`, claiming them), `apps/desktop/src/ui/layout/commands.ts` (panel and layout providers, claiming `window.show.*` and `layout.preset.*`), `apps/desktop/src/ui/commands/project.ts` (recent projects, claiming `file.openRecent.*`), `apps/desktop/src/ui/panels/preview/safe-zones.ts` (set and viewer commands gain `checked`), `apps/desktop/src/ui/commands/defaults.ts` (`app.palette` gets `palette: false`)
- Test: `apps/desktop/test/unit/palette-entries.test.ts`, `apps/desktop/test/unit/settings-search.test.ts`, `apps/desktop/test/integration/app-palette.test.ts`

**Interfaces:**
- Consumes: Task 1's `PaletteEntry`, `registerPaletteProvider`.
- Produces: providers with ids `settings`, `panels`, `layouts`, `recent`. Setting entries: `kind "setting"`, `gutter { icon: "setting" }`, `opens: true`, `value` = `valueText(def, getValue(id))` (`apps/desktop/src/ui/settings/text.ts`) for boolean, number and enum kinds, none for string; `source` = today's detail (section title, for an extension's setting or a title twin); `tip` names the section. Panel entries `{ icon: "panel" }`, `opens: true`; layout `{ icon: "layout" }`; recent `{ icon: "folder" }`, `opens: true`.

- [ ] **Step 1: Failing unit tests**: Interface Size's entry has `value "100%"` and no `restart` anywhere in the entry's words (assert `JSON.stringify(entry)` and `entry.does()` don't match `/restart/i`: "Nothing in the palette ever shows a restart badge or restart wording."); Editor Command has no `value` ("long text values and paths are not shown"); Language's entry has `value "English"`; changing `kinetic.appearance.uiScale` updates the listed value (Review Focus 5); `Show Timeline` is listed once, kind `panel`; a saved preset is `layout`; a recent project is `project`; Command Palette is not listed ("Command Palette is hidden from its own list."); a chosen safe-zone set has `gutter { check: true }` and the others `{ check: false }`.
- [ ] **Step 2: Failing integration test** in `app-palette.test.ts`: "a setting row's value updates in place; the title does not move": Ctrl+K, `typeText(app, "interface")`, wait for the row; record the title's left x; set the setting through `window.kinetic.settings` as `app-settings.test.ts` does; `await app.waitFor(<the row's value text is "110%">)`; the title's x is unchanged.
- [ ] **Step 3: Run** the unit and integration files → fail.
- [ ] **Step 4: Implement** the four providers beside their areas, each registered and unregistered with its area's commands.
- [ ] **Step 5: Run** → pass; `npm run check:fast` green.
- [ ] **Step 6: Commit** `feat(palette): settings, panels, layouts and recent projects as providers`.

### Task 3: Kit: key caps and the Menu row

**Risk:** Medium. New kit pieces with fixed geometry the owner judged by eye; snapshots pin them.

**Files:**
- Create: `apps/desktop/src/ui/look/kit/KeyCaps.tsx`, `apps/desktop/src/ui/look/kit/MenuRow.tsx`
- Modify: `apps/desktop/src/ui/look/kit.css`, `apps/desktop/src/ui/look/tokens.css` (`--k-keycap-ctrl-w: 30px`, `--k-keycap-alt-w: 26px`, `--k-keycap-shift-w: 35px`, `--k-keycap-key-w: 40px`, `--k-menu-row-gutter: 16px`, the fade mask token), `apps/desktop/src/ui/look/icons.tsx` (`PanelIcon`, `LayoutIcon`, `OpensIcon`: an arrow out of a box, 16 grid, 1.5 strokes, drawn as on the look page), `apps/desktop/src/ui/look/KitShowcase.tsx` (rows of every gutter, mark and key case; one at 390px), `apps/desktop/src/ui/look/kit/use-is-cut.ts` if the drop-out needs it
- Test: `apps/desktop/test/unit/kit-keycaps.test.ts` (new), `apps/desktop/test/integration/app-kit-snapshots.test.ts` (run `npm run kit:snapshots -- --update`, review the new images)

**Interfaces:**
- Produces: `KeyCaps({ shortcut }: { shortcut: string })` — splits `canonicalShortcut` into Ctrl/Alt/Shift slots (always rendered, empty when unused) and the key (`keyName`), each a bordered cap; `aria-hidden` (the row carries `aria-keyshortcuts`).
  `MenuRow({ id, title, gutter, opens, value, source, shortcut, active, dimmed, checked, description, tip, onPick, onHover })` — `role="option"`, `aria-selected`, `aria-checked` when `gutter` is a check, `aria-disabled` when dimmed, `aria-description={description}`; title fades when cut (never "…"); `value` drops out whole when it doesn't fit; the keys never shrink.

- [ ] **Step 1: Failing unit tests** in `kit-keycaps.test.ts` (render with the existing kit test setup), each named after the owner's words: "On the right: shortcut key caps, flush right, with fixed Ctrl/Alt/Shift/key slots and never truncated." (`Shift+L` renders four slots, Ctrl and Alt empty; `Ctrl+Alt+Shift+R` fills all four); "The fixed modifier slots leave gaps, macOS style." (`F11` keeps three empty modifier slots); "Left gutter: a check for on/off and one-of commands, or the kind icon." (check vs `setting` icon vs empty); "After the title, small and dim: the opens-elsewhere arrow, then the setting's current value." (DOM order title, arrow, value); "No middle column." (the row has exactly gutter, title block, keys as children).
- [ ] **Step 2: Failing integration tests** in `app-kit-snapshots.test.ts` (or `app-look.test.ts`, whichever measures kit geometry today): on the showcase, every row's title starts at the same x and each key slot's left x is equal down the list ("never truncated": each cap's `scrollWidth <= clientWidth`), also in the 390px row; a long title is cut with the fade, its text has no "…"; a value that doesn't fit is absent, not "D…".
- [ ] **Step 3: Run** `npx vitest run apps/desktop/test/unit/kit-keycaps.test.ts` and `npm run kit:snapshots` → fail.
- [ ] **Step 4: Implement** from the look page's `.item`, `.gut`, `.keys`, `.cap`, `.out` rules, translated to tokens.
- [ ] **Step 5: Run** → pass; `npm run kit:snapshots -- --update`, check each new image by eye against the look page; `npm run check` (full) green.
- [ ] **Step 6: Commit** `feat(kit): key caps and the menu row`.

### Task 4: The palette draws Menu rows

**Risk:** Medium. Replaces the shipped row; screen reader wording and unavailable rows are new.

**Files:**
- Modify: `apps/desktop/src/ui/palette/Palette.tsx`, `apps/desktop/src/ui/palette/palette.css` (drop `.k-palette-cat`, `.k-palette-kbd`, `.k-palette-detail`, `.k-palette-check`), `apps/desktop/src/ui/commands/registry.ts` (`unavailableReason(c: Command): Text<"description"> | undefined`: "Needs the {panel} panel on screen" for a `needsPanel` command whose `when` passes but whose panel is off screen), `apps/desktop/src/ui/palette/commands-provider.ts` (lists such commands with `unavailable`)
- Test: `apps/desktop/test/integration/app-palette.test.ts`, `apps/desktop/test/unit/palette-entries.test.ts`

**Interfaces:**
- Consumes: `MenuRow`, `KeyCaps` (Task 3); entries (Tasks 1–2).
- Produces: section headers (`role="presentation"`, quiet, 24px) before each section in the unfiltered list only; when filtered, the section goes into the row's tooltip (`palette.tip.group`: "In the {area} group"; a setting's: `palette.tip.section`, "In Settings at {section}"; a second key: `palette.tip.alsoKey`, "Also {shortcut}").

- [ ] **Step 1: Failing tests**: unit — a `needsPanel: "x"` command with `x` off screen is listed with `unavailable` "Needs the X panel on screen"; with `when` false it is not listed. Integration, named with the owner's words — "The zig-zag in today's palette is fixed by the Menu row.": with the empty query and with "s", every row's title left x is equal and every key slot's left x is equal; "The area shows only as quiet section headers in the unfiltered list, and in the tooltip when filtered.": headers present for "", absent for "loop", and the Loop Playback row's tooltip text contains "Playback"; "Unavailable rows are dimmed with their reason for panel-bound commands": a test command with `needsPanel` on a closed panel is shown, `aria-disabled="true"`, reached by `press(app, "ArrowDown")`, and `press(app, "Enter")` leaves the palette open with nothing run (wait two animation frames with the file's `frames()` helper, then assert).
- [ ] **Step 2: Run** `npm run test:integration -- app-palette` → fail.
- [ ] **Step 3: Implement.** Strings: the three `palette.tip.*` keys and `palette.unavailable.panel` ("Needs the {panel} panel on screen"), with notes.
- [ ] **Step 4: Run** → pass; `npm run check:fast` green.
- [ ] **Step 5: Commit** `feat(palette): menu rows, section headers and unavailable rows`.

### Task 5: Anchored height and the Palette Rows setting

**Risk:** Medium. Kit Dialog placement plus a viewport clamp; the field must hold still across resizes.

**Files:**
- Modify: `apps/desktop/src/ui/look/kit/Dialog.tsx` (`place?: "top"`), `apps/desktop/src/ui/look/kit.css` (`.k-dialog--top`: `margin-top: var(--k-palette-top)`, `margin-bottom: auto`, `max-height: calc(100vh - var(--k-palette-top) - var(--k-palette-bottom))`), `apps/desktop/src/ui/look/tokens.css` (`--k-palette-top`: 24px under the menu bar as on the look page; `--k-palette-bottom`), `apps/desktop/src/ui/palette/Palette.tsx` (Dialog `bare`, `lightDismiss`, `place="top"`), `apps/desktop/src/ui/palette/palette.css` (list `max-height: min(calc(var(--k-palette-rows) * var(--k-control-h)), …the room left)`, `min-height: var(--k-control-h)`, `flex: 0 1 auto`), `apps/desktop/src/shared/settings/core.ts` (the setting), `apps/desktop/src/shared/strings/en/app-settings.ts`
- Test: `apps/desktop/test/unit/settings.test.ts` (or the file that covers core settings' defaults), `apps/desktop/test/integration/app-palette.test.ts`; regenerate `docs/generated/` with `npm run docs:gen`

**Interfaces:**
- Produces: setting `kinetic.appearance.paletteRows` — section `appearance`, scope `user`, kind `{ type: "number", min: 6, max: 14, step: 1 }`, default `8`, `applies: "live"`, `agent: "allowed"`, keywords `["command palette", "results", "rows"]`, title `settings.appearance.paletteRows.title` ("Palette Rows", slot `label`, note: "Settings row label, Appearance: how many results the command palette lists before it scrolls."), description `settings.appearance.paletteRows.description` ("How many results the command palette lists before it scrolls. A short window lists fewer.", slot `description`, note: "Under Palette Rows in Settings. The palette never reaches past the window's bottom, so a short window shows fewer rows than set."). The palette writes the value to `--k-palette-rows` on its sheet.

- [ ] **Step 1: Failing unit tests** (the settings guide's four): default 8; 5 and 15 and 8.5 rejected; reset gives 8; listed in the generated settings doc.
- [ ] **Step 2: Failing integration tests**, named with the owner's words — "the top is anchored and never moves": open the palette, record the field's top; `typeText(app, "loop")`, wait for one row, top equal; clear the query, wait for the full list, top equal. "The sheet grows downward over the app, capped at 8 rows": the list's height is 8 × the row height with the empty query (headers count against it), and nothing outside the dialog changed its box (compare the dock's rect before and after). "The setting changes the cap": set it to 12, wait for the list's height to equal 12 rows without reopening ("Applies live"). "A short window clamps": `await app.resize(800, 420)`, wait until the sheet's bottom is within the window minus `--k-palette-bottom`, the list keeps at least one row, the field's top equal to before (Review Focus 2). "No title bar or X": the dialog has no header and no close button. "A click outside closes the list stage too.": a press on the backdrop closes it.
- [ ] **Step 3: Run** `npm run test:integration -- app-palette` and the unit file → fail.
- [ ] **Step 4: Implement.** The clamp is CSS against the viewport, so a resize re-caps with no listener.
- [ ] **Step 5: Run** → pass; `npm run docs:gen`; `npm run check:fast` green.
- [ ] **Step 6: Commit** `feat(palette): anchored top, rows setting, window clamp`.

### Task 6: Value scope, `asks`, and routing asks into the palette

**Risk:** High. Changes where G and every future value command answer, and makes some commands unavailable; a mistake sends input to the wrong field or hides a working command.

**Files:**
- Modify: `apps/desktop/src/ui/values/registry.ts` (`ValueKind.scope: "app" | "project"`, required; resolution steps 1–4 of the spec; `requestValue` returns `"home" | "ask" | "none"`), `apps/desktop/src/ui/commands/registry.ts` (`runCommand(id, opts?: { via?: "palette" })`; `runVia(): "palette" | undefined`, set only during the synchronous part of `run`; `setAskCheck(fn: (kindId: string) => Text<"description"> | true)` that `isAvailable`/`unavailableReason` consult for a command with `asks`), `apps/desktop/src/ui/commands/overlays.ts` (drop `"value"`; `PaletteStage = { stage: "list" } | { stage: "ask"; ask: AskRequest; back: { query: string; index: number } | null }`; `openPaletteAsk(ask, back)`, `getPaletteStage()`, `usePaletteStage()`), `apps/desktop/src/ui/values/QuickValue.tsx` (reads the ask from `usePaletteStage` until Task 7 folds it in), `apps/desktop/src/ui/panels/preview/frame-kind.ts` (`scope: "app"`), `apps/desktop/src/ui/panels/preview/commands.ts` (`playback.goTo` gets `asks: "playhead"`)
- Test: `apps/desktop/test/unit/values.test.ts`, `apps/desktop/test/unit/commands.test.ts`, `apps/desktop/test/integration/app-values.test.ts`

**Interfaces:**
- Produces: `interface AskRequest { title: Text<"menu" | "title">; values: readonly AskValue[]; at: number }`, `interface AskValue { kindId: string; apply(v: unknown): void }` — `requestValue` always builds `values.length === 1`, `at: 0`. A kind without `scope` fails to define (throws naming the kind).

- [ ] **Step 1: Failing unit tests**: a kind without `scope` throws; run via palette + app kind + home on screen → `"ask"`, the host's `open` not called; run via palette + project kind + home on screen → `"home"`; not via palette, app kind, home off screen → `"ask"` with `back: null`; project kind, home off screen → `"none"` and nothing opens ("Project and element values whose panel is closed are unavailable."); a command with `asks` of a project kind whose home is off screen is unavailable with reason "Needs the {panel} panel on screen", and its shortcut does nothing (`matchShortcut` returns undefined); `runVia()` is `"palette"` inside a sync `run` and `undefined` after an `await`.
- [ ] **Step 2: Failing integration test** in `app-values.test.ts` (Review Focus 1): palette open in its list stage, an agent-style `requestValue("playhead")` from `app.ui(...)` with the Preview closed: `await app.waitFor(<the palette is in its ask stage, one dialog open>)`; with the Preview on screen instead: the frame number edits in place and the palette closes.
- [ ] **Step 3: Run** `npx vitest run apps/desktop/test/unit/values.test.ts apps/desktop/test/unit/commands.test.ts` and `npm run test:integration -- app-values` → fail.
- [ ] **Step 4: Implement.** `values/` installs `setAskCheck` when it starts (the registry imports nothing from `values/`).
- [ ] **Step 5: Run** → pass; update the existing quick-box tests that assumed the `"value"` overlay; `npm run check` (full) green.
- [ ] **Step 6: Commit** `feat(values): value kinds carry a scope; app asks go to the palette`.

### Task 7: The ask stage

**Risk:** High. Focus moves, held keys and two ways back, in the one sheet; the quick box is removed.

**Files:**
- Create: `apps/desktop/src/ui/palette/AskStage.tsx` (from `QuickValue.tsx`'s field)
- Delete: `apps/desktop/src/ui/values/QuickValue.tsx` (and its mount in `apps/desktop/src/ui/shell/App.tsx`); `values.css`'s range rule moves to `palette.css`
- Modify: `apps/desktop/src/ui/palette/Palette.tsx` (the stage switch, Back, Ctrl+K and Esc in both stages, `endHeldKeystrokes()` on entering ask from the list), `apps/desktop/src/ui/look/kit/TextField.tsx` and `kit.css` (`prefix` draws as a chip, max width `--k-palette-chip-w`, ending in "…"; `onPrefix?: () => void` makes it clickable, still `aria-hidden`), the Enter keycap at the field's end becomes a pointer-only button (`tabIndex={-1}`, `aria-hidden`, `onPointerDown` keeps focus in the field) that applies as Enter does, `apps/desktop/src/ui/look/KitShowcase.tsx` (a chip field)
- Test: `apps/desktop/test/integration/app-palette.test.ts`, `apps/desktop/test/integration/app-values.test.ts` (move the quick-box tests to the ask stage), kit snapshots

**Interfaces:**
- Consumes: `usePaletteStage`, `openPaletteAsk`, `AskRequest` (Task 6); `requestName`, `editingName` (`apps/desktop/src/ui/values/words.ts`).

- [ ] **Step 1: Failing integration tests**, named with the owner's words — "look A, the command's name as a chip in the field": Ctrl+K, `typeText(app, "go to")`, `press(app, "Enter")`, `await app.waitFor(<the field has a chip "Go to Frame" and the value selected>)`; the field's top equals the list stage's. "Backspace on an empty field goes back": `press(app, "Backspace")` (clears), `press(app, "Backspace")` again, wait for the list with query "go to" and Go to Frame… highlighted. Held Backspace (keyDown with `repeat` through the harness's raw-key path, marked `// raw-key: a held key's repeats`) clears "120" and stays in ask. A click on the chip goes back. "Esc closes everything": from ask, `press(app, "Escape")`, wait until no dialog; nothing applied. Ctrl+K in ask closes. "Back from a G-opened ask shows a fresh list": Preview closed, `press(app, "G")`, wait for ask, Backspace on the empty field, wait for an empty query with the first row highlighted. A held G types no "g" and a held Enter on the list row does not apply (existing held-key tests, moved). "Enter is a real button for touch": a click on the Enter cap with "240" typed moves the playhead to 240. Invalid "12x" + Enter: the error replaces the hint in the same box, announced, stage stays. Review Focus 4: in ask from the palette, close the project via `app.ui(...)`; wait until no dialog; frame unchanged; Ctrl+K then shows a fresh list.
- [ ] **Step 2: Run** `npm run test:integration -- app-palette app-values` → fail.
- [ ] **Step 3: Implement.** The ask field is a new input (keyed by the stage) so the screen reader hears "Go to Frame, editing, 120, selected".
- [ ] **Step 4: Run** → pass; `npm run kit:snapshots -- --update` for the chip, checked by eye; `npm run check:fast` green.
- [ ] **Step 5: Commit** `feat(palette): ask for a value in place`.

### Task 8: What Enter does, in words

**Risk:** Low. Strings and getters only; a guard keeps every built-in covered.

**Files:**
- Modify: every built-in command definition (`apps/desktop/src/ui/commands/defaults.ts`, `commands/project.ts`, `panels/preview/commands.ts`, `panels/preview/safe-zones.ts`, `layout/commands.ts`, `settings/palette.ts`'s providers) to give `does` and, where Enter leaves the palette, `opens: true` (Open Project…, Show Project Folder, Keyboard Shortcuts, Settings, Export Settings…, Import Settings…, Save Layout Preset…, Move Panel…, Show Safe Zones Folder, Sandbox Guide); the strings area files beside each title key (`menus.ts`, `preview.ts`, `layout.ts`, `safe-zones.ts`, `transfer-extensions.ts`, `errors-and-writes.ts`); provider defaults in the palette area file; `apps/desktop/test/fixtures/locales/xx.json`
- Test: `apps/desktop/test/unit/palette-does.test.ts` (new guard), `apps/desktop/test/unit/locales.test.ts`

**Interfaces:**
- Produces: keys `command.<id>.does` (slot `description`, sentence case, no period, under 120 characters, plain cause and effect per `docs/guide/copy.md` and the owner's copy tone), e.g. `command.playback.goTo.does` "Asks for a frame here", `command.file.open.does` "Asks for a project folder in a system window". Defaults: `palette.does.turnOn` "Turns {command} on", `palette.does.turnOff` "Turns {command} off" (a `checked` command without its own words), `palette.does.setting` "Opens Settings at {section}", `palette.does.panel` "Shows the {panel} panel", `palette.does.layout` "Arranges the panels as {preset}", `palette.does.project` "Opens the project {project}". Each note says where the line is ("the line under the command palette's list") and what each placeholder holds.

- [ ] **Step 1: Failing guard test** `palette-does.test.ts`: after starting the core's command areas with the unit harness, every registered built-in command has `does` or is `checked` (defaults cover it) or is claimed by a provider; no `does` text matches `/restart/i` ("Nothing in the palette ever shows a restart badge or restart wording."); every command whose title ends in "…" and leaves the palette has `opens: true`.
- [ ] **Step 2: Failing locale test** in `locales.test.ts`: with `xx`, `t("palette.does.setting", { section: "X" })` is the xx text with "X" in it.
- [ ] **Step 3: Run** `npx vitest run apps/desktop/test/unit/palette-does.test.ts apps/desktop/test/unit/locales.test.ts` → fail.
- [ ] **Step 4: Write** the words (ux-writing skill; the look page's script has a first draft for most commands), and add `"palette.does.setting": "Xx Öpéns Séttîngs àt {section}"` to `xx.json`.
- [ ] **Step 5: Run** → pass (the strings lint and usage checks included); `npm run check:fast` green.
- [ ] **Step 6: Commit** `feat(palette): every entry says what enter does`.

### Task 9: The action line

**Risk:** Medium. A new fixed line in the sheet; screen reader wording must not double up.

**Files:**
- Modify: `apps/desktop/src/ui/palette/Palette.tsx`, `apps/desktop/src/ui/look/kit/Dialog.tsx` only if the foot needs a `quiet` variant (else the palette draws its line inside the body with the foot's tokens), `apps/desktop/src/ui/look/tokens.css` (`--k-palette-action-h: 32px`)
- Test: `apps/desktop/test/integration/app-palette.test.ts`

- [ ] **Step 1: Failing integration tests**, named with the owner's words — "a fixed-height line under the list says what Enter does for the highlighted row, in plain words": open the palette, highlight Loop Playback (off), wait for the line "Turns Loop Playback on"; `press(app, "ArrowDown")`, wait for the next row's words; the line's height is equal for every row and with no results (empty line, same height). "For an unavailable row it gives the reason": highlight the panel-bound test row, wait for "Needs the … panel on screen", the line's Enter cap hidden (`visibility: hidden`, its box kept). The line is `aria-hidden`; the highlighted option's `aria-description` equals the line's words. The ask stage has no action line. A setting row's line is "Opens Settings at Appearance" and the whole sheet's text contains no "restart" (case-insensitive) with every setting row highlighted in turn.
- [ ] **Step 2: Run** `npm run test:integration -- app-palette` → fail.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → pass; `npm run check` (full) green.
- [ ] **Step 5: Commit** `feat(palette): the action line`.

### Task 10: Settings opens on a setting with the cue

**Risk:** Medium. A kit cue on another control kind; the owner's cue limits are strict.

**Files:**
- Modify: `apps/desktop/src/ui/look/kit.css` and the kit control a setting row focuses (`apps/desktop/src/ui/settings/controls.tsx` wires it): a shared cue class built from `InlineNumber`'s (`apps/desktop/src/ui/look/kit/InlineNumber.tsx`) — the control's own focus ring fades in once, `--k-dur`, ease-out, opacity only; reduced motion: it just appears; `apps/desktop/src/ui/shell/SettingsDialog.tsx` (cue the target control when opened with `settingId`)
- Test: `apps/desktop/test/integration/app-palette.test.ts`, `apps/desktop/test/integration/app-settings.test.ts`

- [ ] **Step 1: Failing integration tests**, named with the owner's words — "Picking a setting opens Settings at that setting, with the cue.": Ctrl+K, `typeText(app, "interface")`, `press(app, "Enter")`, wait for Settings with the focus in Interface Size's control and one running animation on its ring that changes only `opacity`; after `ANIMATIONS_DONE`, the ring is the plain focus ring. With reduced motion: no animation, the ring is there. "Settings are not adjusted in the palette.": no palette row changes a setting's value (Enter on a setting row leaves `getValue` unchanged).
- [ ] **Step 2: Run** `npm run test:integration -- app-palette app-settings` → fail.
- [ ] **Step 3: Implement** one cue helper both `InlineNumber` and the settings controls use (share, don't remake).
- [ ] **Step 4: Run** → pass; `npm run check:fast` green.
- [ ] **Step 5: Commit** `feat(settings): a setting opened from the palette gets the cue`.

### Task 11: The Kinetic menu, notes and docs

**Risk:** Low. A category move and words; tests pin the order.

**Files:**
- Modify: `apps/desktop/src/ui/commands/defaults.ts` (`app.palette` category `"Settings"`), `apps/desktop/src/shared/strings/en/menus.ts` (notes: `command.app.palette` "Kinetic menu item and command (Ctrl+K), above Settings: …", `menu.view` without the palette, `menu.kinetic` "(Command Palette and Settings)", `command.group.settings` lists Command Palette in the shortcut list; `palette.title` and `values.editing` notes name the ask stage instead of the quick box), `docs/guide/app-shell.md` (Commands: the palette's providers, rows and action line; Value requests: scope, `asks`, the ask stage replacing the quick box; the stale "menus and the palette list commands in registration order": the palette sorts by section, then title), `docs/decisions/0011-value-homes.md` (an amendment: the quick box became the palette's ask stage; kinds carry a scope; project kinds off screen are unavailable), `ROADMAP.md` (#132 in its place), `apps/desktop/src/ui/shell/command-areas.ts` comment
- Test: `apps/desktop/test/integration/app-commands.test.ts` (or wherever the menu bar's order is tested)

- [ ] **Step 1: Failing integration test** — "Command Palette moves to the top, above Settings.": open the Kinetic menu with the keyboard, wait for its items; they read Command Palette, then Settings; the View menu has no Command Palette; the shortcut list shows Ctrl+K under Settings.
- [ ] **Step 2: Run** `npm run test:integration -- app-commands` → fail.
- [ ] **Step 3: Implement** and write the docs; `npm run docs:check`.
- [ ] **Step 4: Run** → pass; `npm run check` (full) green.
- [ ] **Step 5: Commit** `feat(commands): command palette heads the kinetic menu`; then comment on #106 (quick keys, the entry `id` seam) and on #63 (the recent provider's `unavailable` "Folder not found" waits on it).

## Redo-better candidates

- **Menus take the key caps** (cost: small; benefit: the menus' shortcut column stops zig-zagging, one way to draw a shortcut). Not in this build; file an issue after Task 3.
- **`settings.open.*` commands could be entries only** (cost: small, but `settingCommandId` users and agents lose a runnable id; benefit: fewer synthetic commands). Keep the commands until an agent use is decided.
- **The shortcut list from entries** (cost: medium; benefit: one listing model for the palette and the list). Later, if the list grows kinds.
