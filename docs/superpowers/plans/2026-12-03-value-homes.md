# Value Homes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Commands that edit a value (G Go to frame first) work whether or not the panel showing that value is open, without ever opening a panel.

**Architecture:** A new extension point in `apps/desktop/src/ui/values/`: value kinds (parse/format/bounds/field options), one home host per kind registered by the panel that shows it, and `requestValue` that edits in the home when its panel is on screen, else opens a quick box in the command overlay slot. A layout query `isPanelOnScreen` decides "on screen"; commands may declare `needsPanel` for panel-bound actions.

**Tech Stack:** Electron, React, TypeScript, Vitest (unit + real-window integration).

**Spec:** `docs/superpowers/specs/2026-12-03-value-homes-design.md`

## Global Constraints

- A command never opens, reveals, re-tabs or un-maximizes a panel (owner: "If preview is closed, the user wants it closed. This could go for any panel.").
- For a kind, commands answer in exactly two places: the home field when its panel is on screen, else the quick box. Focus, selection and click history are never consulted.
- One copy of the field logic: home and quick box use the same kind definition (parse, format, bounds, error words) and the same kit field (`InlineNumber`).
- Built-in kind ids have no dot; extension kind ids are `<owner>.<name>` and their home must be a panel of the same owner.
- No content shifts; the quick box overlays like the palette. No AI-template styling. Strings only through `apps/desktop/src/shared/strings/en/<area>.ts` with slot and translator note.
- Fine modifier is Ctrl, never Alt (Linux window managers grab Alt+drag).
- Integration tests wait with `whenSettled()`/`until`, never fixed sleeps.
- Attention cue hard limits (owner): the home field's existing editing ring fades in once, `--k-dur` (220 ms) ease-out, opacity only; no glow, no other colour, no fill change, no scale, no movement, no repeat, no wider outline; reduced motion = ring appears with no fade; not shown when the user clicks the field.
- Load the design skills (interaction-design, frontend-design, accessibility-audit, ux-writing) for UI steps.

## Review Focus

1. Preview closed while G's box is open, then the user opens the Preview from the menu: the box stays the one place being edited (no second editor opens in the Preview).
2. The project closes or the duration shrinks while the box is open: Enter must not set a frame past the new end or on no project (re-validate on apply; close the box when the project closes).
3. A second request while the box is open (a fast double G, an agent) reselects the same box; once the field has focus, keys type (ruling: text fields keep their keys), so G typed in the box is a letter, not a request.
4. The home panel becomes visible while a request is being resolved (tab switch mid-keypress): resolution reads on-screen state once, at request time.
5. A host registered by a panel that unmounted without unregistering (error boundary): resolution must not call a dead host; registration returns a dispose and the panel error path disposes.

Each line's test is in the owning task (Tasks 2 and 4).

---

### Task 1: `layout.isPanelOnScreen(id)`

**Risk:** Medium. Reads dock state across tabs, maximize and focus mode; a wrong answer sends G to the wrong place.

**Files:**
- Modify: `apps/desktop/src/ui/layout/api.ts` (add to the `layout` object), `apps/desktop/src/ui/panels/visibility.ts` only if needed so both agree
- Test: `apps/desktop/test/integration/app-layout.test.ts`

**Interfaces:**
- Produces: `layout.isPanelOnScreen(id: string): boolean` and `layout.onScreenChange(cb: () => void): () => void` (fires when any panel's on-screen state may have changed).

- [ ] **Step 1: Failing tests** in app-layout.test.ts: `isPanelOnScreen("preview")` is true in the default layout; false after closing it; false when another tab in its group is shown; false when another group is maximized; false when focus mode hides it (read what `toggleFocus` hides first); true while the Preview's own group is maximized; true in Preview fullscreen (F) only if the Preview element is displayed (assert against the DOM's actual visibility).
- [ ] **Step 2: Run** `npm run test:integration -- app-layout` → the new tests fail (no such method).
- [ ] **Step 3: Implement** from dockview's panel/group APIs plus the focus-mode state; one function, no caching.
- [ ] **Step 4: Run** the same command → pass; `npm run check:fast` green.
- [ ] **Step 5: Commit** `feat(layout): ask whether a panel is on screen`.

### Task 2: Value kinds, hosts, `requestValue`, `needsPanel`

**Risk:** Medium. New extension point; ownership rules and dead hosts.

**Files:**
- Create: `apps/desktop/src/ui/values/registry.ts`, `apps/desktop/src/ui/values/index.ts`
- Modify: `apps/desktop/src/ui/commands/registry.ts` (command def gains `needsPanel?: string`; `isAvailable` honours it), `apps/desktop/src/ui/commands/overlays.ts` (overlay `"value"` + the pending request)
- Test: `apps/desktop/test/unit/values.test.ts`, `apps/desktop/test/unit/commands.test.ts` (or the existing registry test file)

**Interfaces:**
- Consumes: `layout.isPanelOnScreen`, `layout.onScreenChange` (Task 1), injected for unit tests via `setOnScreenQuery(fn)`.
- Produces:
  - Value types and kinds, apart (`apps/desktop/src/ui/values/registry.ts` is the reference): `ValueType<T> = { id: string; field(): ValueField<T>; format(v: T): string; parse(text: string): { ok: true; value: T } | { ok: false } }`, where `ValueField<number>` is `Pick<InlineNumberProps, "min" | "max" | "digits">` plus its `error` pair (`{ what, fix }`); `defineValueType<T>(type): () => void` (removing a type removes its kinds, their hosts and their open box); one `fieldParse(type)` adapter turns `parse` into the kit field's `(text) => T | undefined`. `ValueKind<T> = { id: string; owner: string; home: string /* panel id */; type: string /* value type id */; current(): T | null }`.
  - `defineValueKind<T>(kind: ValueKind<T>): () => void` — rejects duplicate ids and owner/id/home mismatches (dot rules in Global Constraints); built-in (dot-less) ids only through `defineBuiltInValueKind`, which the extension API never re-exports.
  - `registerValueHost<T>(kindId: string, host: { panelId: string; open(req: ValueRequestInit<T>): void }): () => void`: the host gets the request, so it applies and announces as the box would.
  - `requestValue<T>(kindId: string, req: { title: Text<"menu" | "title">; apply(v: T): void }): "home" | "box" | "none"` — "none" when `current()` is null (no project) or the kind's type is gone.
  - `useValueRequest()` hook for the box: the pending request as `{ kind, type, title, apply }`, or null.

- [ ] **Step 1: Failing tests**: home on screen → `open()` called, returns "home"; home registered but not on screen → overlay "value" set, returns "box"; no host → "box"; focus elsewhere never changes the answer (call twice with different `document.activeElement`); duplicate kind rejected; `acme.speed` with home `other.panel` rejected; dot-less id via `defineValueKind` rejected; a host whose dispose ran is never called; a host whose `open` throws → falls back to the box and logs once (Review Focus 5); a second `requestValue` while the box is open replaces the request, never stacks (Review Focus 3; Task 4's G test pins that a second G reselects the same box, and that G typed in the field is a letter); `needsPanel: "x"` command unavailable while `isPanelOnScreen("x")` is false.
- [ ] **Step 2: Run** `npx vitest run apps/desktop/test/unit/values.test.ts` → fail.
- [ ] **Step 3: Implement.** On-screen state is read once per request (Review Focus 4).
- [ ] **Step 4: Run** → pass; `npm run check:fast` green.
- [ ] **Step 5: Commit** `feat(values): value kinds, homes and requests`.

### Task 3: The quick box

**Risk:** Medium. New UI surface; focus return and the Space rule.

**Files:**
- Create: `apps/desktop/src/ui/values/QuickValue.tsx`, `apps/desktop/src/ui/values/values.css`
- Modify: the shell that renders overlays (where `Palette` is mounted), strings area file for the box's words
- Test: `apps/desktop/test/integration/app-values.test.ts` (new), kit/look guards via `npm run check:fast`

**Interfaces:**
- Consumes: `useValueRequest` (`{ kind, type, title, apply }`), `fieldParse` (Task 2); the kit `Dialog` the palette uses and `InlineNumber` opened through its `edit()` handle.
- Produces: `<QuickValue />` mounted once in the shell.

- [ ] **Step 1: Failing real-window tests** (with a test kind registered by the test hook): box opens with the current value formatted and fully selected; Enter applies the parsed value and closes; Esc and click-outside apply nothing and close; invalid text shows the field's normal error and keeps the box open; focus returns to the element focused before; the box and the palette never show together; the page layout (all panel rects) is identical before, during and after.
- [ ] **Step 2: Run** `npm run test:integration -- app-values` → fail.
- [ ] **Step 3: Implement** palette-sized and placed, title = `req.title`, one field, no list. Re-validate with `parse` and the kind's bounds at Enter time (Review Focus 2); close when `current()` becomes null.
- [ ] **Step 4: Run** → pass; kit snapshots unaffected (`npm run kit:snapshots`).
- [ ] **Step 5: Commit** `feat(values): the quick box`.

### Task 4: The `frame` type, the `playhead` kind with the Preview as its home, G

**Risk:** Medium. Changes a shipped shortcut's behaviour and refactors the Transport's field.

**Files:**
- Create: `apps/desktop/src/ui/panels/preview/frame-kind.ts` (the `frame` type and the `playhead` kind), `docs/decisions/00NN-value-homes.md` (next free number at merge time; copy 0001 as template)
- Modify: `apps/desktop/src/ui/panels/preview/Transport.tsx` (uses the kind; registers the host), `commands.ts` (`playback.goTo` → `requestValue("playhead", …)`), delete `frame-edit.ts`; `CLAUDE.md` (Extension points row "A command that edits a value shown in a panel → **Value homes** (`apps/desktop/src/ui/values/`)" and a How-to line); `docs/guide/app-shell.md` (commands section: value requests and `needsPanel`)
- Test: `apps/desktop/test/integration/app-values.test.ts`, existing Preview/transport tests stay green unchanged

**Interfaces:**
- Consumes: Tasks 1–3. The parser: today's `parseFrameInput(text, { fps, last })` from `frame-input.ts`; if Task 10 of the M3 plan (`parseTime` in `apps/desktop/src/shared/time-format.ts`) is on main when this branch merges main, use `parseTime` instead — the kind is the only caller either way.
- Produces: built-in value type `frame` (`defineValueType`: integer, field `{ min: 0, max: last, digits, error: preview.frame.invalid.* }`, parse/format through the parser above) and built-in kind `playhead` (`defineBuiltInValueKind`: type `frame`, home `preview`, owner `kinetic`). The Transport registers a `ValueHost` whose `open(req)` opens its `InlineNumber` and commits through `req.apply`, announcing "<req.title>, editing"; its field and the box both read with `fieldParse(frameType)`.

- [ ] **Step 1: Failing tests**: Preview on screen → G opens its frame number in place (existing behaviour); Preview closed / background tab / other group maximized / hidden by focus mode → G opens the box and `layout.serialize()` is equal before and after; typing `45` + Enter in the box goes to frame 45; Preview fullscreen → in place if the readout shows (Task 1's answer); a dialog open → G does nothing; no project → G unavailable; box open, then the Preview is opened from the View menu → only the box edits (Review Focus 1); box open, project closed → box closes, nothing applied (Review Focus 2).
- [ ] **Step 1b: Failing tests for attention and consistency**: a command-opened home field shows the editing ring with the cue class for ≤ 300 ms and a click-opened one does not; with `prefers-reduced-motion: reduce` emulated, no animation runs (computed `animation-name` is `none`); the cue's CSS animates only `opacity` (assert the keyframes' properties); the box and the home field announce the same accessible description ("<title>, editing"); a unit guard iterates every registered command and fails if any imports a panel's internal editor opener (the Transport's opener is module-private; test by `npm run arch` rule or an import scan).
- **G pauses playback in its own `run`, before `requestValue`**, so the home and the box both edit a playhead that holds still (the box follows the value while open, so a moving playhead would also work, but it would be hard to type against). No request hook for it: pausing is the command's business, not the registry's.
- [ ] **Step 2: Run** `npm run test:integration -- app-values` → fail.
- [ ] **Step 3: Implement**; the Transport keeps only look and placement. Add the attention cue to the kit (`InlineNumber` gets `edit({ cue: true })`) so every future home uses the same one.
- [ ] **Step 4: Run** the touched integration files plus `npm run check` (full) → green; `npm run docs:check` green.
- [ ] **Step 5: Commit** `feat(preview): go to frame works with the preview closed`.

## Redo-better candidates

| Candidate | Cost | Benefit |
|---|---|---|
| Move the Settings dialog's "open with focus in setting X" onto a value-home-like request | Small | One way to "take me to this value" |
| Expose `defineValueKind`/`registerValueHost` on kineticApi when the first extension needs it | Small | Plugins get the same G-style commands |
