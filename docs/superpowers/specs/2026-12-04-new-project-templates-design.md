# New Project with templates

Status: owner-approved 2026-12-04 ([#59](https://github.com/cascadingdynamo/kinetic/issues/59), last comment). Replaces the Recent seed of [#31](https://github.com/cascadingdynamo/kinetic/issues/31). Decision record: `docs/decisions/0012-templates-registry.md`. Look check: a static mockup of the dialog, shown to the owner before building.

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

## The shape
- **Templates registry** (ADR 0012): each template has an id, a title key, a default size and a way to produce its files. Blank generates a minimal `project.json` at the chosen size. Example copies `examples/hello-short` from the app's resources (the repo folder in dev) and then sets the chosen size.
- **Command** `project.new` (File → New Project…, Ctrl+N) opens the dialog; the start screen's button runs the same command.
- **Dialog** (kit `Dialog`): template cards as one radio group, the size `Select` with Custom (width and height fields whose room is always reserved), the name field, the folder field with a button that opens the system folder picker, then Cancel and Create.
- **Create** makes `<folder>/<name>`, fills it through the template, adds it to Recent and opens it as any project open does. A failure (no permission, disk full, name taken) shows in the dialog's reserved error line or through the app's existing open-error path, never a new notice style.
- **Files** go through the main process's file-I/O seam (from #113), so the slow-disk CI covers them.
- **Packaging:** the example is an `extraResources` entry in `apps/desktop/electron-builder.config.cjs`; a unit test checks it is there.

## Left to the builder
- Default name when the name is taken (`Untitled`, `Untitled 2`...) or an error until it is changed; the mockup shows the reserved error line either way.
- Which size presets carry short names in the Select (for example "1080 × 1920 (vertical)") and their order.
- Custom width and height bounds (the project schema's limits) and whether odd sizes are rounded for the encoder.
- Where the start-screen button sits next to Open, and the Ctrl+N clash check with the reserved keys.
- Whether the folder field remembers the last folder used (app state, not a setting) or always starts at Documents/Kinetic.
- How the Example's `project.json` is resized: a plain rewrite at creation time is fine, since the project doesn't exist yet and nothing can be undone.
- The format version: new projects are written as format v2 (#169), so the builder takes `main` after #169 merges.
- Tests: registry unit tests (ids unique, default size valid), Blank and Example produce a project that loads, an existing folder is never overwritten, a failed copy shows the error path, and an integration test that runs New Project in a fresh profile whose documents path points at a temporary folder.
