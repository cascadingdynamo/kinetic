# 0011: Value homes: a command asks for a value, the layout decides where

Status: accepted (2026-12-03). Design: `docs/superpowers/specs/2026-12-03-value-homes-design.md`. Plan: `docs/superpowers/plans/2026-12-03-value-homes.md`. (0010 is taken by the modifiers branch; renumber if that changes before merge.)

## Context
G (Go to frame) opened the Preview's frame number and did nothing when the Preview was not on screen. The owner ruled that a closed panel stays closed (no command opens, reveals, re-tabs or un-maximizes a panel), that focus must never decide where a key's input goes, and that the fix must be generic: many coming commands edit a value shown in some panel (in and out points, a clip's start and length, renaming, a property, extension values), and each must not invent its own fallback.

We considered: one home per kind of value plus a quick box (chosen); a fixed order of places (one key could land in three places); a per-kind "home" setting (a setting almost nobody would touch); revealing the closed panel (owner: closed stays closed); the palette for every value (loses editing in place); each command writing its own fallback (not modular).

## Decision
- **A new extension point, value homes** (`apps/desktop/src/ui/values/`). A command that edits one value calls `requestValue(kind, { title, apply })`. A command that only means something with its panel open declares `needsPanel` instead (unavailable while that panel is not on screen). Nothing else may open a panel's editor; a unit guard scans every module that registers commands (`apps/desktop/test/unit/value-requests-guard.test.ts`).
- **Types apart from kinds.** A value type is how a value is typed (parse, format, bounds, error words, the kit field): `frame` first. A value kind is what a value means and names its type and one home panel: `playhead` (home `preview`) first. Kinds sharing a type (`playhead`, `inPoint`, `clipStart`) keep their own homes.
- **Two answers, decided by the layout alone.** The home's field is a host while mounted. If it is registered and its panel is on screen (`layout.isPanelOnScreen`: not closed, not a background tab, not behind a maximized group; a covering fullscreen panel is), it opens in place. Otherwise the quick box opens in the palette's place with the same field. On-screen state is read once per request.
- **Attention.** The home and the box use the same kit editing ring and the same accessible name ("<title>, editing"). A command-opened home gets one quiet cue: `InlineNumber` `edit({ cue: true })` fades the ring in once, opacity only, over `--k-dur`; no glow, colour, fill, size, movement or repeat; none under reduced motion; never on a click.
- **The command owns its side effects.** G pauses playback in its own `run` before asking, so the home and the box both edit a playhead that holds still; the registry has no request hooks.
- **Ownership.** Built-in kinds have bare ids and are defined only by core code. Any other kind is `<owner>.<name>` with a home panel of the same owner; an extension can never be the home of a built-in kind or of another extension's.

## Intended extension API shape (not exposed yet)
When the first extension needs it: `api.defineValueKind({ name, type, home, current, subscribe })` and `api.registerValueHost(kind, { panelId, open })`, with the API injecting the owner (never taken from the caller) and checking the host's panel is the caller's. An API kind must provide `subscribe`: the quick box follows a value through the app store today, which only works for values that live there. A type defined from the API gets an `<owner>.` id.

## Consequences
- G works with the Preview closed, in a background tab or behind a maximized group, and leaves the layout byte for byte as it was.
- A new value command is a kind (and maybe a type) plus one `requestValue` call; its panel registers the host. No command needs to know whether its panel is open.
- M3's time format (`parseTime`) replaces the `frame` type's parser in one line; the Timeline's own time readout, when it comes, is not a home for `playhead`, so G never lands there.
- The consistency guard (`apps/desktop/test/unit/value-requests-guard.test.ts`) reads imports and exported names: command modules (they register commands or build `Command` objects) may not import panel components, hold an editor handle or call `.edit(`, and no UI module outside `values/` and the kit may export an opener named like `(request|open|on|start|begin|focus|show)…(Edit|Editor|Field)…`. Its known limits: a store flag a panel watches to open its own editor, or an event-bus message a panel listens for, has neither an import nor a name to catch. Review holds that line; the rule is the same.
