# The palette asks in place, menu rows (#132)

Status: final, 2026-12-04. Owner-approved: the ask stage (look A), the Menu row, settings in the
palette, the action line, the marks, the height, the scope, Esc, the Kinetic menu, and every
recommendation of the earlier draft (the controller's calls, approved by the owner the same day).
Look page and reference prototype: `.superpowers/sdd/palette-asks/look.html` (in the main
checkout). Research: `research.md` beside this file. Builds on value homes
(`docs/superpowers/specs/2026-12-03-value-homes-design.md`, ADR 0011) and PR #143
(`endHeldKeystrokes` on a dialog's open and close, Enter on a setting entry).

## Intent

Picking a command that needs a value turns the Command Palette into the question, in the same
sheet, Spotlight/Alfred style. The quick box stops being a second overlay: it *is* the palette's
ask stage. The palette asks only about **application controls** (Go to Frame… first; later other
app-scope values), never about project or element fields. Rows are built like a desktop menu. The
palette is built to grow (owner: "as versatile as possible"): its entries come from providers and
its rows from one data model, so new kinds of entries and later tools plug in without touching its
core.

## Decisions

Every line is the owner's (2026-12-04). "Approved" marks a controller recommendation the owner
approved.

- **Ask stage:** look A: the command's name as a chip in the field. Backspace on an empty field
  goes back.
- **Row style:** "Menu", as a starting point ("better than live"). Left gutter: a check for on/off
  and one-of commands, or the kind icon. After the title, small and dim: the opens-elsewhere arrow,
  then the setting's current value. On the right: shortcut key caps, flush right, with fixed
  Ctrl/Alt/Shift/key slots and never truncated. No middle column.
- **Settings in the palette:** setting rows show their current value; long text values and paths
  are not shown. Nothing in the palette ever shows a restart badge or restart wording. Picking a
  setting opens Settings at that setting, with the cue. Settings are not adjusted in the palette.
- **Action line:** a fixed-height line under the list says what Enter does for the highlighted row,
  in plain words. For an unavailable row it gives the reason.
- **Marks:** "…" means the row asks for more; the arrow means it opens elsewhere; no mark means it
  acts at once.
- **Height:** the top is anchored and never moves. The sheet grows downward over the app, capped at
  8 rows; the ask stage is short. It is an overlay, so nothing in the app shifts.
- **Palette Rows setting** (owner: "Rows can probably be a setting bc it depends on users screen
  size and orientation… 6-14 default 8"): the cap is a setting, 6 to 14, default 8, applied live.
  The sheet never reaches past the window's bottom: the cap in use is the smaller of the setting
  and the rows that fit.
- **Scope:** the palette asks only for application controls, never project or element fields.
  Value kinds carry a scope (app vs project/element) and the palette offers only app-scope kinds.
  The mechanism is general.
- **Esc** closes everything.
- **The Kinetic menu:** Command Palette moves to the top, above Settings.
- **Closed panels stay closed:** commands never reopen a panel.
- **The zig-zag** in today's palette is fixed by the Menu row.
- Approved: the area shows only as quiet section headers in the unfiltered list, and in the tooltip
  when filtered.
- Approved: no title bar or X.
- Approved: unavailable rows are dimmed with their reason for panel-bound commands and missing
  projects; other unavailable rows stay hidden, as today.
- Approved: project and element values whose panel is closed are unavailable. They don't fall back
  to the quick box from the palette; the quick box itself stays for G and the like, as the
  palette's ask stage (G with the Preview off screen opens it directly).
- Approved: no filter chips yet. Quick keys: a note on #106 only.
- Approved: Enter is a real button for touch (the Enter keycap at the ask field's end).
- Approved: Command Palette is hidden from its own list. A click outside closes the list stage too.
  Back from a G-opened ask shows a fresh list.
- Approved: a row that asks in a window outside the palette (Open Project…) shows both "…" and the
  arrow.
- Approved: the fixed modifier slots leave gaps, macOS style.
- Owner: the palette is built for growth: providers, a row data model, an ask stage that takes a
  list of values, and named seams for chips, modes and quick keys (see "Extending the palette").
  Nothing speculative is built.

## Approaches

- Rows: **Menu** (picked); Calm (a held state slot, the value only on the highlighted row) and
  Current (today's columns, aligned) were compared on the look page and dropped.
- Ask stage: **A**, a chip in the field (picked); B, a title bar with the command's name, was the
  runner-up; C is out.

## Goals

- One sheet, two stages: **list** (search) and **ask** (type a value), then **done**.
- One place a command's question appears when its home is not on screen: the ask stage. G with no
  palette open lands straight in it.
- A general mechanism: any registered app-scope value kind can be asked for.
- The field stays at one spot in both stages, while filtering and across window resizes; the
  sheet's bottom edge is the only one that moves.
- Rows built from slots derived from what each kind of entry carries (the matrix), so the title
  and the keys start at the same x on every row.

## Non-goals

- Quick answers under the field (Start/End for a frame, a setting's choices). A later step.
- Asking for shortcuts (#45, #106), value history, the ask stage on the extension API.
- Project or element kinds in the palette: a later owner decision, never a default.
- Filter chips, modes, quick keys, a Recent section: seams only.

## Anti-goals (a failure even if it works)

- A second overlay, or the palette closing and something reopening in its place.
- The field moving between stages, while results filter, or when the window resizes.
- An Inspector field, clip property or Project-tab setting offered for typing in the palette.
- A held G or Enter typing into the new field (PR #143's rule).
- Per-kind UI in the palette: the ask stage takes everything from the value type (hint, range,
  error, parse), and rows from the entry model (no kind-specific JSX).
- A restart mark or restart words anywhere in the palette.

## The stage model

```
            Ctrl+K                Enter on a row that asks             Enter (valid)
  closed ─────────────► LIST ───────────────────────────────► ASK ──────────────► closed (done)
     ▲  G, home not on screen                                  │ ▲  Enter (invalid): stays, error
     └───────────────────────────────────────────────────────►─┘ │
                      Backspace on an empty field, or a click on the chip ──► LIST
  Esc, Ctrl+K or a press outside, in any stage ──► closed, nothing applied
```

- **List.** Search as today (fuzzy over titles). Enter on a row that does not ask runs it and
  closes.
- **Ask.** The search field becomes the value field in the same place: the chip at its start, the
  current value formatted and all selected, the type's range and the Enter key at its end, the
  type's hint on the line under it. The sheet is the field plus that line; its bottom edge rises.
- **Done.** Enter applies and closes. No toast: the playhead moved (copy.md, "No toast for a
  change you can see").
- **Esc** closes everything from either stage. **Ctrl+K** closes too: the list stage does this
  today; in today's quick box Ctrl+K does nothing (the field keeps its keys), so the ask stage
  gains it.
- **Back** (Backspace on an empty field, or a click on the chip) returns to the list with the query
  and highlighted row as they were. Opened by G (no list before), Back shows a fresh list: empty
  query, first row highlighted. Backspace counts only as a new press (`!e.repeat`) on a field that
  was already empty before that keydown, so holding Backspace to clear "120" never leaves the stage.
- **Invalid Enter:** the error takes the hint's line (same reserved height), the field's frame turns
  `--k-bad`, the words are announced, the stage stays. Typing clears it.
- **Empty Enter** closes with nothing applied (the quick box's rule today).
- A request for the same kind while asking selects all again; the value going away (project closed)
  closes the palette. Both carried over from the quick box.
- **The request is a list of values.** Every ask today takes one value; the stage holds a list
  and an index so a later two-value command (a loop range: "Set Loop Range: In", Tab, "Out",
  Enter applies) needs no new stage. Only the one-value case is built.

## How a value kind declares its scope

`ValueKind` gains a required `scope: "app" | "project"` (required so every kind decides on purpose;
"project" covers project and element values). `playhead` is `app`: where you are looking is app
state, not project data. (Settings already use the word scope for user/machine/project-local; the
two live in different modules.) Settings are not value kinds: a setting row opens Settings.

A command that asks names its kind: `Command.asks` (a kind id). The registry then knows, before
running it, that the row asks (the palette's "…" stage) and whether it is available.

Resolution, extending value homes:

1. Run from the palette and the kind is `app` → the palette switches to its ask stage.
2. Home host registered and its panel on screen → edit in place (unchanged).
3. Kind is `app` → the palette opens in its ask stage (this replaces the quick box).
4. Kind is `project` and its home is not on screen → the command is unavailable (dimmed in the
   palette with "Needs the {panel} panel on screen"; its shortcut does nothing), as `needsPanel`.

Step 1 means a command picked in the palette asks in the palette even when its home is on screen:
the eyes are on the palette. A request from an agent while the palette is open is not the
palette's run; it follows steps 2–4. "Run from the palette" holds for the synchronous part of the
command's `run`; a command that awaits before asking falls to steps 2–4.

## G with no palette open

G runs `playback.goTo` → `requestValue("playhead")`. Preview on screen: the frame number opens in
place with the cue, as today. Otherwise the palette opens directly in the ask stage at its usual
spot, calling `endHeldKeystrokes()` first so the held G does not type "g" (the kit Dialog already
does this when it opens). Entering the ask stage from the list calls it too (the dialog is already
open there, so the palette calls it itself): a held Enter must not apply at once.

## Keyboard rules

| Key | List | Ask |
|---|---|---|
| Typing, Space | filters | types (text fields keep Space) |
| Up / Down | moves the highlight, unavailable rows included | nothing for now (later: quick answers) |
| Enter | runs, or moves to ask; on an unavailable row, nothing | applies and closes; invalid: error, stays |
| Backspace | edits the query | edits; on an already-empty field, a new press goes back |
| Esc, Ctrl+K, a press outside | close | close, nothing applied |
| Tab, Shift+Tab | stay in the field | stay in the field (later: next or previous value) |

## Screen readers

- Moving to ask, focus goes to the ask field (a new input, so the change is heard): "Go to Frame,
  editing, 120, selected", described by the hint and the range ("of 449"). The same words as the
  home field (`values.editing`).
- Back: focus returns to the search field; the active row is read through `aria-activedescendant`.
- The action line's words are the highlighted option's `aria-description`, read with the row; the
  line itself is `aria-hidden` (one voice per fact). An unavailable row is `aria-disabled` and its
  description is the reason.
- An on/off or one-of row is `aria-checked`.
- An error is announced once per Enter (`Announce urgent nth`), as the quick box does.
- The dialog keeps its accessible name, Command Palette, in both stages (bare: `aria-label`).
- The chip is `aria-hidden` (the field's name already says it); its click is a mouse-only Back.
  The Enter button is pointer-only too (`tabIndex -1`, the keyboard has Enter).

## Height: anchored top, grows downward

- Today the palette is a centred native `<dialog>` whose height follows the result count, so
  filtering moves the field up and down. Its list is already capped at 8 rows
  (`max-height: calc(8 * var(--k-control-h))` in `commands.css`, 224px at 100%); what is new is
  the anchor, the setting and the window clamp.
- The sheet's top edge sits at one fixed place under the menu bar (`--k-palette-top`; the look
  page has it 24px under the menu bar). The sheet grows and shrinks downward with the results up
  to the cap, then the list scrolls. It is an overlay, so nothing in the app moves.
- **The cap is the Palette Rows setting** (`kinetic.appearance.paletteRows`, 6–14, default 8,
  applies live). Section headers count against it (it is a height: rows × the row height). Why 8
  by default: with about 60 entries with a project open, the empty query and any one- or
  two-letter query fill the cap, so the everyday palette reads as one size; a narrow query
  ("loop") and the ask stage are shorter and shrink from the bottom. It sits in Appearance, beside
  Interface Size: both are about how much of the window the interface takes, and the right number
  depends on the screen's size and orientation, like the interface size does. A section of its own
  for one setting would be thinner than the rest.
- **The window clamps it.** The sheet never reaches past the window's bottom edge minus a margin
  (`--k-palette-bottom`): the list's height is the smaller of the setting's rows and the room left,
  so a short or portrait window still works. The field and the action line are never squeezed; the
  list keeps at least one row. Resizing the window while the palette is open re-caps it without
  moving the field (the clamp is CSS against the viewport, so it follows a resize by itself).
- The kit Dialog gets a placement prop (`place="top"`); nothing outside the kit restyles it.
- The ask stage: the chip has a max width (`--k-palette-chip-w`) and ends in "…" (the chip names
  a command; the "asks here" mark is the title's, never cut there); the range slot is held for the
  widest range; the hint and the error share one reserved line (`reserveError`). No action line.

## What a row carries (owner: "categorize everything that can show up")

Every kind of palette entry, now and planned, and which bits it shows. **Shown** = in the row;
**Tip** = tooltip and accessible description only; **–** = not applicable. The title is always
shown. "Header" means the area is a quiet section header when the list is unfiltered. A check shows
only for what Enter changes right here; a setting's current value is dim text after its title.
**Restart is never shown in the palette.**

| Entry kind | When | Gutter (kind icon) | State / value | Shortcut | Area | Restart | Unavailable | Source | Enter |
|---|---|---|---|---|---|---|---|---|---|
| Command (Undo, Go to Start) | now | – (the default needs no mark) | – | Shown; second key Tip | Header, Tip | – | hidden (`when`) | – | acts |
| On/off command (Full Screen, Loop Playback, Focus Mode, Crop Marks) | now | check when on | the check | Shown | Header, Tip | – | hidden | – | acts |
| One-of command (Safe Zones: {set}, Viewer) | now | check on the chosen one (today's palette shows none: these commands have no `checked`; a fix) | the check | Shown | Header, Tip | – | hidden (set doesn't fit) | – | acts |
| Command that asks elsewhere (Open Project…, Export Settings…, Save Layout Preset…) | now | – | – | Shown | Header, Tip | – | hidden | – | opens elsewhere ("…" and the arrow) |
| Asking command (Go to Frame…; Set In/Out, Preview Zoom % in M3) | now | – | – (the ask stage shows it) | Shown | Header, Tip | – | hidden; a project-scope kind with its home off screen: dimmed, reason | – | asks here ("…", no arrow) |
| Panel-bound command (Go to Line…, Timeline zoom) | M3 (none registered today) | – | – | Shown | Header, Tip | – | Shown dimmed, reason ("Needs the Code panel on screen") | – | acts |
| Show panel (Show {panel}) | now | panel | – (the dock is the state) | Shown if bound | Header, Tip | – | – | – | opens elsewhere (arrow) |
| Layout preset (built-in and saved) | now | layout | – (the layout drifts after applying; no "current") | Shown if bound | Header, Tip | – | – | – | acts |
| Recent project (Open Recent: {project}) | now; missing #63 | folder | – | – | Header, Tip | – | Shown dimmed, "Folder not found" (once #63 can tell) | – | opens elsewhere |
| Setting, on/off (App tab) | now | setting | "On"/"Off", dim after the title | – until #106 | Header, section Tip | – | – | – | opens Settings on that setting |
| Setting, choice (Language; Time Format in M3) | now | setting | "Deutsch", dim after the title | – | Header, section Tip | – | – | – | opens Settings on that setting |
| Setting, number (Interface Size, Runs Kept, Palette Rows) | now | setting | "110%", dim after the title | – until #67/#106 | Header, section Tip | – | – | – | opens Settings on that setting |
| Setting, text (Editor Command) | now | setting | – (a path; too long) | – | Header, section Tip | – | – | – | opens Settings on that setting |
| Project setting (Project tab) | none registered yet | setting | dim after the title | – | Header, section Tip | – | hidden without a project | – | opens Settings on that setting |
| Extension command | API now, none in tree | – | as its kind | Shown | Header, Tip | – | as its kind | Shown: owner's name, dim after the title | as its kind |
| Extension setting | now | setting | as its kind | – | Header, section Tip | – | – | Shown: its section's title (today's detail) | opens Settings on that setting |
| Template (New from {template}) | #146 | template | – | – | Header, Tip | – | – | Shown when from an extension | opens elsewhere |
| Recent or frequent use | later | – | – | – | a "Recent" section first when unfiltered; its rows not repeated below | – | – | – | – |

Shortcut asks (#45, #106) are an ask-stage value type, not a row kind.

## The Menu row

Built like a desktop menu, macOS especially: one thing on the left, one on the right, the title
filling the space between. No middle column.

```
[gutter 16: check or kind icon] [title, then small dim marks; flex] ...... [Ctrl][Alt][Shift][key]
```

- **Gutter** (16px): the check for an on/off or chosen command, which Enter changes right here;
  otherwise the kind icon (setting, panel, layout, project, template); commands have none. An
  on/off *setting* shows the setting icon: the palette does not change it.
- **After the title**, small and dim, in this order: the "opens elsewhere" arrow, a setting's
  current value ("110%", "Deutsch", "On"), an extension's name. The value gives way first: if it
  does not fit whole it drops out (never a stub such as "D…"); a long text value (a path) is never
  shown. No restart mark.
- **A cut title fades out at its end instead of ending in "…"**, because "…" means "asks here".
- **Keys**, flush right, never cut: each modifier has its own fixed slot in a fixed order (Ctrl
  30px, Alt 26px, Shift 35px) and the last key its own column (40px, "Space" fits), so every key
  lines up down the list; an unused modifier leaves its gap. Caps with short words, not ⌃⌥⇧: they
  read the same on Windows, Ubuntu and Arch-based systems. A second key (`altShortcuts`) is in the
  tooltip. The widest real shortcut, Ctrl+Alt+Shift+R, fits at 390px with nothing cut; the group is
  140px.
- **The action line** under the list (32px, the kit Dialog foot's look, always there in the list
  stage) says what Enter does on the highlighted row: "Turns Loop Playback off", "Asks for a frame
  here", "Opens Settings at Appearance", "Shows the Timeline panel"; on an unavailable row, the
  reason, and its Enter key hidden. The words come from the entry (each built-in command has its
  own; providers give defaults per kind; an extension command without words gets "Runs
  {command}").
- **Left out of the row:** the area (a header when unfiltered, the tooltip when filtered), a second
  shortcut, a text setting's value, and an unavailable row's reason (action line, tooltip and
  accessible description; the row is dimmed).
- **Unavailable rows:** hidden as today when the command has no meaning (`when`, no project); shown
  dimmed with the reason where showing it helps (a panel-bound command, a project-scope ask whose
  home is off screen, a missing project once #63 can tell). Arrow keys reach them; Enter does
  nothing.

Today's palette zig-zags: in `commands.css` the area (`.k-palette-cat`) has no width and the
shortcut (`.k-palette-kbd`) has a 32px minimum (`--k-space-6`), right-aligned, while a setting's
detail (`.k-palette-detail`) and the check sit before them and push both. The Menu row replaces
those classes. The menus draw a shortcut as one right-aligned `Kbd` string, so their key column
zig-zags the same way; the build makes the key caps a kit piece the menus can take up later (a
follow-up, not this build).

## Extending the palette

The palette is a small core (stages, search, rows, the action line) fed by providers. Adding a kind
of entry or a later tool adds a provider or a field, never a branch in the palette.

- **Entry providers.** One registry (`registerPaletteProvider`, like the other registries: an id,
  the entries now, a subscribe, an unregister). Today's sources each become one: commands,
  settings, panels (Show {panel}), layout presets and recent projects. Commands stay the action
  extension point: an entry built from a command runs it, and a provider that presents a family of
  commands (the `window.show.*` ones, say) claims those ids so the plain commands provider skips
  them. Templates (#146), an extension's entries and later modes add a provider.
- **The row is data.** A `PaletteEntry` says: id, kind, title, section (the area), gutter (a check
  state or a kind icon), detail (value, source), opens-elsewhere, asks, keys, what Enter does,
  the unavailable reason, the tooltip's extras, and how to run it. Providers fill it in; one row
  component draws every entry.
- **The ask stage takes a list of values** (see the stage model).
- **Seams, not built:** filter chips and modes filter by the entry's `kind` and provider id;
  quick keys (#106, Spotlight Tahoe's "gf" for Go to Frame…) map a typed key to an entry's stable
  `id`; a Recent section is a provider-independent ordering step before the sections.
- On the extension API later: a provider and an entry's words (`does`) for an extension's commands.
  Not in kineticApi 0.x now.

## Checked against Spotlight and Alfred (`research.md`)

Spotlight's row columns are unconfirmed (no text source describes them), and iOS Spotlight was not
researched. Where the research differs from the owner's rulings, the rulings win: Esc closes
everything (the research suggests stepping back one level), and the sheet grows downward (it
suggests a reserved list height).

- **One right-edge slot (Alfred):** the Menu row has one: the keys. A check sits on the left, as in
  menus, so on/off commands carry both without a second right column.
- **Filter chips (Spotlight Tahoe):** not yet; a seam (above).
- **Values taken in sequence (Spotlight actions):** the ask request is a list (above).
- **Quick keys (Spotlight Tahoe):** a note on #106.

## Reused, not remade

The quick box's field (TextField `prefix` → chip, `figures`, `end`, `reserveError`), its words
(`requestName`, `editingName`), the value types and kinds, `endHeldKeystrokes`, and the editing ring
and cue from value homes. `QuickValue.tsx` becomes the palette's ask stage; the overlay slot's
`value` entry folds into `palette` with a stage. The cue a setting gets when Settings opens on it is
the same ring fade as the frame number's (`InlineNumber` `edit({ cue: true })`): PR #143 only puts
the focus in the setting's control, so the cue there is new.

## The Kinetic menu

`app.palette` moves from View to the Settings category. It is already registered before
`app.settings` (the first entry in `commands/defaults.ts`), and a menu lists its commands in
registration order, so the Kinetic menu then reads Command Palette, then Settings. In the shortcut
list it moves to the Settings group. Strings: the notes of `command.app.palette`, `menu.view`,
`menu.kinetic` and `command.group.settings` change.

## Left to the builder

- Where the stage state lives; the slot token values; the new icons (panel, layout, the
  opens-elsewhere arrow; template with #146) drawn on the icon grid.
- The fade at a cut title is a mask; its gradient lives in `tokens.css` as a token (no gradient
  fill, no colour literal outside tokens).

## Tests (acceptance)

list → ask → done; Esc from each stage; Ctrl+K from each stage; Back by Backspace and by chip;
held Backspace stays; held G and held Enter type nothing; the field's top is equal (measured)
across list, ask, filtering, G's direct open and window resizes; the setting changes the cap; a
short window clamps the list and the sheet stays inside the window; the title's start x and each
key slot's x are equal on every row; no key cap is cut at 390px; a project-scope kind never
reaches the ask stage; an unavailable panel-bound row is dimmed, reachable and inert; no restart
words or marks in the palette; the Kinetic menu order.
