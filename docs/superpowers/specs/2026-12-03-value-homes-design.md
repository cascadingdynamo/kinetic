# Value homes: commands that edit a value whose field may be closed

Status: design, owner-approved approach (option 1, "one home per kind of value"), 2026-12-03.

## Why

Pressing **G** (Go to frame) with the Preview closed does nothing: the command only knows how to
open the Preview's frame number, and when the Preview is not on screen the request is dropped
(`apps/desktop/src/ui/panels/preview/frame-edit.ts`). Going to a frame is still a valid thing to
want with only the Timeline open.

The owner ruled two things:

- **A closed panel stays closed.** No command reopens or reveals a panel as a side effect, for any
  panel. Only an explicit "show panel" action opens panels.
- **The fix must be generic.** Many coming commands edit a value that lives in a panel's field:
  Inspector values, renaming a clip, the Timeline's time readout, extension values. Each one must
  not invent its own fallback.

And on the first sketch (focused panel answers first): the same key must not land in different
places depending on which panel was clicked last ("the button effectively swapping panels").

## Goals

- One mechanism through which a command asks for a value, independent of which panel shows it.
- Predictable: for a given kind of value, a command has exactly two places it can answer: the
  kind's **home** field (when on screen) or the **quick box**. Which one depends only on whether
  the home's panel is on screen, never on focus or click history.
- Closed panels stay closed.
- Extensions can add kinds of value and homes for them, without taking over built-in kinds.
- G works today with the Preview closed.

## Non-goals

- Exposing this through the extension API (kineticApi) now. The design must allow it; the API
  surface comes with the first extension that needs it (ADR records the intended shape).
- Changing what the Preview's frame field looks like or how it edits (Task 9/10 own that).
- Commands that only mean something with their panel open (see "Panel-bound commands") get no
  quick box.

## Anti-goals (a failure even if it works)

- A command that opens, reveals, un-maximizes or re-tabs a panel.
- G editing the Timeline's readout sometimes and the Preview's other times.
- A second, differently-behaving copy of a field: the quick box and the home share the type's
  parsing, formatting, bounds and error words (each draws its own field; see settled detail 5).
- The quick box shifting content: it overlays, like the palette.

## Approaches considered

1. **One home per kind of value + quick box (chosen by the owner).** Each kind names one home.
   Home on screen → edit in place; otherwise → quick box. Other panels may still show the value
   and let a click edit it, but commands never target them. Two answers, decided by layout only.
2. Fixed order (Preview, then Timeline, then box). Predictable once learned, but one key can land
   in three places. Rejected: more places to look.
3. A per-kind "home" setting. Most flexible, but a setting almost nobody would touch. Rejected.

Earlier rejected: revealing the closed panel (owner: closed stays closed); palette-only for every
value command (loses editing in place, undoes #29); each command writing its own fallback (not
modular).

## Design

### Concepts

- **Value type** — what a value is and how it is typed: parse, format, bounds and the kit field's
  options. Shared by every kind of that type, so the home and the quick box behave the same:
  `frame` first; later number, text, colour (`defineValueType`). (Controller ruling, 2026-12-03:
  "what kind of value" is split from "what it means".)
- **Value kind** — what a value means, which a command can ask for: `playhead` first. A kind
  names its type and its one home, so several commands that edit the same meaning land in the
  same place, while kinds sharing a type (`playhead`, `inPoint`, `clipStart`, all `frame`) keep
  their own homes. Built-in kinds are bare ids (`playhead`); extension kinds are
  `<owner>.<name>`.
- **Home** — the one in-place field that commands use for a kind. A kind declares its home as a
  panel id. The `playhead` home is the Preview's frame number (the Transport's readout).
- **Host** — a mounted field that can open its edit mode for a kind, given the command's request
  (its title and apply), so it applies and announces exactly as the box would. The home's panel registers a
  host while its field is mounted. (Other panels may show the same kind without registering as
  host; a click on them still edits in place, as normal kit behaviour.)
- **Quick box** — the palette asking a question: a bare kit Dialog (no header, divider or X) in the
  palette's place and width, overlaying. One wide input line with the command's title as a small
  prefix, the number large and monospaced, the type's range and an Enter keycap at the right, and
  one hint line from the type below that turns into the error in the same reserved spot. Enter
  applies and closes; Esc or clicking outside closes with nothing applied. No result list.
  (Owner asked for a palette-like box 2026-12-03; this replaces "top of the window, titled".
  #132, owner-approved, will make it the palette's own asking stage.)

### Resolution (the whole rule)

`requestValue(kind, …)` from a command:

1. If the kind's home host is registered **and its panel is on screen** (visible: not a background
   tab, not hidden behind another maximized group; Preview fullscreen counts as on screen) → the
   host opens its edit mode in place.
2. Otherwise → the quick box opens.

Focus, selection and click history are never consulted. Nothing opens, reveals or re-tabs a panel.

### Panel-bound commands

Some commands only mean something with their panel open (the Code panel's Go to line, Timeline
zoom). They are not value requests: they declare the panel they need, and with it closed or not
on screen they are unavailable (existing `when`: the shortcut does nothing, the palette lists them
as it lists any unavailable command today). This is the same rule, written down so new commands
pick one of the two shapes on purpose.

### The first type and kind: `frame` and `playhead`

- Type `frame`: an integer frame in `0 … last`, parsed and formatted through the shared time format
  (`kinetic.editing.timeFormat`, Task 10: seconds / timecode / frames; input accepts `1.5s`,
  `00:00:01:15`, `45`). Until Task 10 lands, frames only.
- Kind `playhead` (type `frame`, owner `kinetic`): home the Preview's frame number. The Transport
  registers the host while mounted (replacing today's `onFrameEditRequest`).
- Apply: the same as today's frame editor (pause on edit, set frame).
- G (`playback.goTo`) calls `requestValue("playhead", …)` instead of `requestFrameEdit()`.

### Where it lives

`apps/desktop/src/ui/values/` (new): the kind registry, host registration, `requestValue`, and the
quick box component. It plugs into the commands' overlay slot (`commands/overlays.ts`) so it never
stacks with the palette or another overlay. A decision record in `docs/decisions/` (next free
number) records the extension point and the intended kineticApi shape; CLAUDE.md gets an
Extension points row ("A command that edits a value shown in a panel → **Value homes**") and a
How-to line.

### Extensions (designed for, not exposed now)

An extension may define kinds under its own owner id and be the home only for kinds it defines,
with one of its own panels. It cannot be the home of a built-in kind or of another extension's.

### UI work (the "occasional UI work")

The quick box is the only new surface: palette-sized and placed, title = the command's title,
one field, no list, Enter/Esc as above. It follows the kit and look rules (no content shift, no
AI-template styling, strings through the strings table). Its look gets checked on a look page
alongside the next batch of window-2 controls.

## Tests the builder must cover

- Preview on screen → G opens its frame field in place (unchanged behaviour).
- Preview closed / background tab / behind another maximized group / focus mode hiding it → G
  opens the quick box; the layout is byte-for-byte unchanged afterwards (serialized layout equal).
- Preview fullscreen → in place.
- Quick box: typing a frame + Enter goes there; Esc and click-outside apply nothing; invalid input
  shows the field's normal error and keeps the box open; it never coexists with the palette.
- Timeline open with its own time readout (once Task 10 lands): G still uses the Preview or the box,
  never the Timeline.
- A panel-bound command with its panel closed does nothing on its shortcut.
- Kind registry: duplicate kind and type ids rejected; an extension cannot claim a built-in kind's home.

## Consistency: which commands use this (owner, 2026-12-03)

Every command that edits one value is a value request; every command that only means something
with its panel open declares `needsPanel`. Nothing else may open a panel's editor directly.

| Command | Kind (meaning) | Type | Home | When |
|---|---|---|---|---|
| Go to frame (G) | `playhead` | `frame` | Preview frame number | now |
| Set in point to a typed time | `inPoint` | `frame` | scrub bar bracket | M3 |
| Set out point to a typed time | `outPoint` | `frame` | scrub bar bracket | M3 |
| Set clip start | `clipStart` | `frame` | Inspector | M3 |
| Set clip length | `clipLength` | `frame` | Inspector | M3 |
| Rename clip (F2) | `clipName` | text | Inspector name | M3 |
| Set a selected clip's property by keyboard | `propertyValue` | that property's | its Inspector row | M3 |
| Preview zoom to a typed % | `previewZoom` | number | Preview zoom control | M3 |
| Plugin values | `<owner>.<name>` | any type | the plugin's panel | when needed |
| Go to line, Timeline zoom | — | — | `needsPanel` | panel-bound |

A guard test lists every registered command and fails if one calls a panel's internal editor
opener instead of `requestValue` (the opener is not exported outside its panel).

## Attention: knowing where the input went (owner, 2026-12-03)

The risk: used to the box, the user opens the Preview, presses G, and the typing goes into a
small field in a corner without them noticing. So:

- **Same editing look in both places.** The home field's editing state and the box's field use
  the same kit editing ring (the `InlineNumber` typing state: accent border + focus ring tokens).
- **One quiet cue when a command opens a home in place.** The field's existing editing ring fades
  in once over `--k-dur` (220 ms), ease-out, opacity only. Owner: "a brief highlight may be initially made
  to be loud", so these are hard limits: no glow, no colour other than the ring's own token, no
  fill or background change, no scale, no movement, no bounce, no repeat, no extra outline width.
  With reduced motion on, no fade: the ring simply appears. The cue is not used when the user
  clicks the field themselves.
- **The box always opens in one spot** (the palette's place) with the command's title.
- **Screen readers hear the same either way:** the command title and "editing" (e.g. "Go to
  Frame, editing").
- The cue goes on the next look page for the owner before merge.

## Settled details (controller's calls after the builder check; correct any)

1. **"On screen" is one layout query.** Add `layout.isPanelOnScreen(id)` in `layout/api.ts`: false for a closed panel, a background tab, a group hidden behind another maximized group, and a panel hidden by focus mode. Today's `usePanelVisible()` only knows tab visibility; extend `panels/visibility.ts` if needed so both agree. Changes to `layout/api.ts` and `visibility.ts` are in scope.
2. **Preview fullscreen:** "on screen" means the home field is actually showing. If the fullscreen Preview shows the frame readout, G edits it in place; if not, the quick box. The builder checks which it is today.
3. **Narrow Preview:** today the frame editor opens over the timecode when the number is hidden; that is an overlay (no shift) and counts as in place. With no project open the command is unavailable, as today.
4. **One copy of the field logic.** The `frame` type owns parsing, formatting, bounds (`0 … last`, from the store's fps and duration) and the error words (`preview.frame.invalid.*`). The Transport's frame readout is refactored to use the type's definition (through the one `fieldParse` adapter the box uses too); it keeps only its look and placement.
5. **Quick box field (as built):** a palette-style kit `TextField` (new options: `prefix`, `figures`, an error pair `{ what, fix }`) in a `bare` kit `Dialog`, not the home's `InlineNumber`. The type supplies parse, format, bounds, error words, `hint()` and `range()`; the box has no frame-specific code. (Owner asked for a palette-like box 2026-12-03; the earlier call, "the kind's `InlineNumber`, no new kit mode", is replaced. #132, owner-approved, will turn the box into the palette's own asking stage.)
6. **Overlay slot:** `overlays.ts` gains a `value` entry carrying the request (kind, title, apply). G while another overlay or dialog is open does nothing, like other commands. A second request while the box is open (a fast double G, an agent) reselects the same box; once the field has focus, keys type (text fields keep their keys), so G there is a letter. G pauses playback in its own run before asking, so the home and the box edit a playhead that holds still. Closing the box puts focus back where it was, as the palette's dialog does.
7. **Starting content:** the current value, formatted, all selected.
8. **API shape:** `requestValue(kind, { title, apply })`: the command passes its own title. Callable from any command run (keys, menus, palette; the palette closes first because the overlay slot holds one thing).
9. **Panel-bound commands:** a declarative `needsPanel?: panelId` on the command definition that the registry turns into availability through `isPanelOnScreen`. No current command needs it (the Code panel and Timeline zoom come later); test it with a test command.
10. **Ownership:** a kind id with a dot must start with its owner id (`<owner>.`), and its home must be a panel of the same owner; dot-less (built-in) kinds are registered only by core code (not reachable from the extension API). Layout unchanged = `layout.serialize()` equal before and after.

## Left to the builder

- Exact API names and types (`defineValueKind`, `registerValueHost`, `requestValue` are working
  names).
- How "on screen" is read (the dock's visibility, `usePanelVisible`, or a layout query), as long
  as background tabs and maximized-away groups count as not on screen.
- Whether the quick box reuses `Palette`'s Dialog directly or a shared shell component.

## Shipping

Its own branch (`feat/value-homes`), its own minor release after review, independent of the M3
streams. Task 10 (time format) and the Inspector tasks build on it.
