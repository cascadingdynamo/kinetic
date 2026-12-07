# New Project with templates

Status: owner-approved 2026-12-04 ([#59](https://github.com/cascadingdynamo/kinetic/issues/59), last comment). Replaces the Recent seed of [#31](https://github.com/cascadingdynamo/kinetic/issues/31). Decision record: `docs/decisions/0013-templates-registry.md`. Look check: a static mockup of the dialog, shown to the owner before building.

## Why
Kinetic can only open a project folder that already exists. Making one means copying `examples/hello-short` by hand or writing `project.json` yourself. A new project made inside the app makes testing and giving feedback easier on any machine, packaged builds included, and the MCP server work comes after it.

## Goals
- Make a new project from inside the app, on Windows and Linux, in dev and packaged builds.
- Start from a template: Blank, or the Example that ships in the installers.
- Pick the video size at the same time, with a sensible default per template.
- One place where templates are listed, so more can plug in later without touching the dialog.

## Non-goals
- No user-saved templates yet ("save this project as a template"). The registry leaves room for them.
- No templates from extensions yet. The registry is shaped so the extension API can expose it later (see the ADR).
- No frame-rate choice: every new project is 30 fps. Changing it afterwards is the project's own business.
- No Recent seed: the Example is reached through New Project, not listed under Recent on first start.

## Approaches
- **A. Template and size chosen separately (chosen).** Template cards (Blank, Example), then a size row with presets. Each template sets a default size, which the user can change.
- **B. One flat list of template-and-size pairs** ("Blank 1920×1080", "Blank 1080×1920", "Example 1080×1920"...). Rejected: the list would grow with every template, since each new template multiplies by every size.

## Approved choices (verbatim from the owner's comment)
> Owner approved (2026-12-04): New Project with templates (option A: template and size chosen separately).
> - **Entry points:** File → New Project… (Ctrl+N) and a start-screen button.
> - **Dialog:** template cards (Blank, Example), a size row (presets 1920×1080, 1080×1920, 1080×1080, 3840×2160, 1280×720, plus custom, all at 30 fps; each template sets a default size), then name and folder (default Documents/Kinetic), then Create, which opens the new project.
> - **Templates registry:** a new extension point, so user-saved and extension templates can plug in later. Built-in templates only for now.
> - **Example:** ships in the installers.
> - **Order:** starts after #169 merges, so new projects use format v2. A mockup comes first for the owner's look check.
> - Replaces #31's Recent seed.

### Scalability (owner, 2026-12-05)
The look was approved for a first version ([#59](https://github.com/cascadingdynamo/kinetic/issues/59), comments of 2026-12-05), with one early concern:
> Owner's early concern: scalability ("for an initial work it's fine"). The build should keep the template list and the code that loads it ready for many templates (for example, a list that stays usable and fast as templates grow), without building that out now.

> Owner clarified the scalability concern (2026-12-05): more templates over time, custom (user-saved) templates and imported templates. The registry and ADR already leave room for those sources, but the dialog as mocked up is built for exactly two cards.
>
> For the build: the template picker must hold any number of templates. That means a scrolling grid of cards that works for 2 and for 30, search or filter once the list is long, and a fixed spot for a later "Import template…" / "Save as template" entry so adding them shifts nothing. The first version still ships only Blank and Example; import and custom templates come later.

So: the picker is a grid of cards that scrolls inside a fixed area, a search field appears once the list is long, and the picker's header holds a reserved spot for the later import and save entries. Import and user-saved templates are not built now; the registry and the picker take them without a redesign. The scaling mockup is `.superpowers/look-templates/scaling.html`.

**Order (owner, 2026-12-05):** #59 runs alongside M3 Window 2 instead of after M3, because the owner needs it to test M3 (`ROADMAP.md`).

## The shape
- **Templates registry** (ADR 0013): each template has an id, a title key, a default size and a way to produce its files. Blank generates a minimal `project.json` at the chosen size. Example copies `examples/hello-short` from the app's resources (the repo folder in dev) and then sets the chosen size.
- **Command** `file.new` (File → New Project…, Ctrl+N) opens the dialog; the start screen's button runs the same command.
- **Dialog** (kit `Dialog`): template cards as one radio group, the size `Select` with Custom (width and height fields whose room is always reserved), the name field, the folder field with a button that opens the system folder picker, then Cancel and Create.
- **Create** makes `<folder>/<name>`, fills it through the template, adds it to Recent and opens it as any project open does. A failure (no permission, disk full, name taken) shows in the dialog's reserved error line or through the app's existing open-error path, never a new notice style.
- **Files** go through the main process's file-I/O seam (from #113), so the slow-disk CI covers them.
- **Packaging:** the example is an `extraResources` entry in `apps/desktop/electron-builder.config.cjs`; a unit test checks it is there.

## Builder decisions (settled 2026-12-05)
What the design left to the builder, decided when the plan was written (`docs/superpowers/plans/2026-12-05-new-project-templates.md`). Each can be reopened by the owner.

**The picker (scaling)**
- **Grid:** three equal columns at any count, cards of one fixed size; a third template later fills the empty cell beside Blank and Example instead of resizing them. Why: a card never changes size as templates are added, so 2 and 30 look like the same control.
- **Fixed height while open:** the grid's viewport is as tall as the rows it needs, up to two and a half rows (the half row shows there is more). Its height is set when the dialog opens and never changes while it is open, whatever the search shows; the scrollbar's gutter is always reserved (`scrollbar-gutter: stable`).
- **Header row:** "Start from" on the left; on the right, the search field (once the list is long) and the reserved spot for the later "Import template…" / "Save as template" entry: one `MoreButton` that is not built now. The row is always one control tall, so the search field and the button appear without moving anything.
- **Search** appears when the registry holds more than six templates (more than two full rows). It filters by the card's title, ignoring case and accents. Filtering never changes the chosen template; a chosen card that is filtered out stays chosen (Create still uses it). Down arrow from the field goes to the first shown card; Enter in the field chooses the first shown card. No match: the grid's area shows a one-line empty state at the same height.
- **Keyboard:** one Tab stop (the chosen card); Left and Right move one card (wrapping), Up and Down move one row (staying in the column, stopping at the ends), Home and End go to the first and last shown card; the focused card scrolls into view and is chosen (a radio group: choosing follows focus).
- **Card:** the frame drawn at the template's default shape and the name. The name has a fixed width with an ellipsis and the full name in the tooltip and accessible name (UI rule for name labels). A later template may bring its own thumbnail (an optional `thumbnail` path in the registry entry, not used by built-ins now).
- **Order:** the registry's order (built-ins first, in registration order); later sources append. Grouping by source (built-in, yours, imported) is left to the import work.
- **Kit:** the card grid is a new kit control, `CardPicker` (a radio group of cards in a scrolling grid), so the look guards hold and later pickers can reuse it.

**The dialog**
- **Default name:** "Untitled" for Blank and "Example" for the Example; when that folder exists in the chosen folder, the next free one ("Untitled 2", "Untitled 3"…), asked of main when the dialog opens and when the folder changes. A name the user typed that is taken shows "A folder with this name already exists" in the reserved error line; Create stays enabled and pressing it shows the same line.
- **Valid names:** the Windows rules apply on every OS, so a project can move between machines: not empty, no `< > : " / \ | ? *` or control characters, no trailing dot or space, not a reserved device name (`CON`, `NUL`, `COM1`…), at most 100 characters, and short enough that the build folder `.<name>.creating-<12 hex>` fits 255 UTF-8 bytes (#215; `apps/desktop/src/shared/file-name.ts`, the one length rule for any name the app turns into a file name; within it a name also fits Windows' 255 UTF-16 units). One shared check (`apps/desktop/src/shared/templates/name.ts`) for the dialog and main.
- **Sizes:** the owner's five presets in his order (1920 × 1080, 1080 × 1920, 1080 × 1080, 3840 × 2160, 1280 × 720), then Custom. Each option's words come from the `size.describe` strings, the same words the status bar uses ("1920 × 1080 px, 16:9", "1080 × 1920 px, 9:16 Vertical"; the form the owner approved, 2026-12-05), so the vertical size says so without a separate label list.
- **Custom bounds:** whole numbers from 16 to 7680 each way; an odd number is rounded up to the next even one when the field commits (H.264 needs even sizes), shown in the field. The fields' room is always reserved (as approved).
- **Start screen:** "New Project…" sits before "Open Project…" in the actions row, as the primary button; Open becomes a plain button. Why: a fresh install has nothing to open. The row's height doesn't change.
- **Ctrl+N:** not reserved and not used by any command; the registry's clash check covers it.
- **Folder:** remembers the last parent folder used (app state, `lastNewProjectParent` in `state.json`, not a setting); the first time, Documents/Kinetic, made on Create if missing.
- **Example's size:** the copied `project.json` is upgraded to format v2 with `migrateText` and its width and height set with the text-preserving JSON edit, then written once. No operation: the project doesn't exist yet and nothing can be undone.
- **Format:** new projects are format v2 (#169 has merged).
- **Copying a resource template:** everything in its folder except `.kinetic/` (local prefs a dev run may have left) and `project.json.backup`; symlinks are refused. Files are made in a hidden sibling folder (`.<name>.creating-<random>`) and renamed into place, so a failed copy leaves no half project; the hidden folder is removed on failure.
- **Never overwrites:** a target folder that exists and isn't empty is refused before anything is written; an existing empty folder is used.
- **Command id:** `file.new`, beside `file.open` and `file.close` (the spec's `project.new` was a placeholder name).

**Tests:** the design's tests (registry ids unique and default sizes valid, Blank and Example produce a project that loads, an existing folder is never overwritten, a failed copy shows the error path, an integration test of New Project in a fresh profile whose Documents folder is a temporary one), plus the picker's scaling tests (30 registered templates: the grid scrolls, the dialog's size doesn't change while searching or scrolling, the keyboard moves across rows; 2 templates: one row, no search field, the header row the same height).
