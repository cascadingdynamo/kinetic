# 0013: Templates registry: where a new project starts from

Status: accepted (2026-12-04). Design: `docs/superpowers/specs/2026-12-04-new-project-templates-design.md`. Issue: [#59](https://github.com/cascadingdynamo/kinetic/issues/59).

## Context
New Project (owner-approved 2026-12-04) lets the user start from a template: Blank and the Example for now. The owner wants user-saved templates and extension templates to plug in later without changing the dialog. We considered hard-coding the two choices in the dialog (each new template would edit it), and one flat list of template-and-size pairs (it grows with every template; rejected in the design's Approaches).

## Decision
- **A new extension point, the Templates registry.** A template is a description plus a way to make its files:
  - `id`: built-ins have bare ids (`blank`, `example`); any other is `<owner>.<name>`, as for settings and value kinds.
  - `title` (and `defaultName`, the Name field's start): a strings key (UI text lives in the strings files), or `{ text }` for words a person typed (a user-saved or imported template's own name); `templateText` gives the words, and the public `registerTemplate` refuses a key the English strings don't hold. Built-ins are listed first, whenever they were registered.
  - `defaultSize`: `{ width, height }` in pixels, chosen in the size row when the template is picked. Every new project is 30 fps.
  - `source`: how it produces the files. `{ kind: "generated" }` writes a minimal `project.json` at the chosen size (Blank). `{ kind: "resource", path }` copies a folder that ships with the app and then sets the chosen size (Example: `examples/hello-short`).
- **Where it lives.** The descriptions are shared code with no Node (`apps/desktop/src/shared/templates/`), so the UI lists them and main makes them from one list. Making the files is main's job (`apps/desktop/src/main/templates/`): one function per source kind, through the file-I/O seam. One helper resolves a resource folder: the packaged app's `resources` folder, or the repo in dev.
- **Packaging.** A `resource` template's folder is an `extraResources` entry in `apps/desktop/electron-builder.config.cjs`; a unit test checks every built-in resource template has one.
- **Never overwrites.** Making a project into a folder that exists and isn't empty fails; the dialog shows why.

## Many templates (owner, 2026-12-05)
The owner expects more templates over time, user-saved ones and imported ones. So the registry is a list with a change signal, not two constants: `registerTemplate(def)` returns a function that removes it, `listTemplates()` gives the current list built-ins first in their own order, then in registration order, and `subscribeTemplates(cb)` tells the dialog when it changes. Listing reads only the descriptions (no file is read until Create), so a long list costs nothing to show. An entry may carry an optional `thumbnail` (a picture inside its folder) for later sources; built-ins draw their frame from `defaultSize`. The dialog's picker (the kit's `CardPicker`) is a scrolling grid with search once the list is long (whether the search shows, and the grid's height, are fixed when the dialog opens: a template added while it is open adds a card and nothing else moves) and a reserved header spot for the later import and save entries; see the design's builder decisions.

## How an extension would register one later
Not exposed yet. When the first extension needs it: `api.registerTemplate({ name, title, defaultSize, files })`, with the API adding the owner to the id (never taken from the caller) and `files` a folder inside the extension, copied like a `resource` template. A user-saved template would be a third source kind (`{ kind: "folder", path }`, a folder under the user's data) listed from app state. Neither changes the dialog: it lists whatever the registry holds.

## Consequences
- A new built-in template is one entry in the shared list (and, for a resource template, its folder and `extraResources` line); the dialog and the command don't change.
- The dialog never knows how a template makes its files; main never knows how the dialog looks.
- The Example's first form is `examples/hello-short`; the Feature Showcase template replaces it later as another entry.
