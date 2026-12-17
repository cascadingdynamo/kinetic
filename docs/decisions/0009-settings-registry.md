# 0009: One settings registry, four homes

Status: accepted (2026-12-02). Design: `docs/superpowers/specs/2026-12-01-settings-design.md` (Addendum 2 wins where it differs).

## Context
Settings grew by hand: `uiScale`, `editorCommand` and `userPresets` were fields in one zod schema, next to things the app only remembers (window bounds, recent projects, the dock layout). Each new setting meant a schema field and a hand-built dialog section, with its own validation and no search, reset, doc or export. M3 brings project settings and edit operations, and the drag-and-dock build brings the first new options (safe zones), so each would land as another one-off. An extension had no way to declare an option at all.

## Decision
- **One registry.** Every setting is one declaration (`defineSetting` in `apps/desktop/src/shared/settings/`; extensions later through `api.registerSetting`): id `<owner>.<section>.<name>`, section, scope, `kind`, default, title and description as strings keys, optional `check`, `applies` and `agent`, and `since`. The dialog rows, Settings search, reset, import/export and the generated doc all come from it.
- **`kind` is the declaration, as data.** `boolean`, `number` (min, max, step, unit), `enum`, `string` (maxLength) or `json` (with its own zod schema, no control). The zod schema is derived from it (`schemaOf`), so the same declaration can be serialised for the doc, the CLI and agents, and a control is chosen from it, not hand-built.
- **Four homes.** `user` (`settings.json`, exported), `machine` (`machine.json`, never exported: paths and hardware), `project` (a `prefs` member of `project.json`, travels with the project) and `project-local` (`<project>/.kinetic/prefs.json`, git-ignored).
- **Settings are not state.** What the app remembers on its own (window, recent projects, dock layout, dismissed hints) moves to `state.json`. It has no row, no reset and no export.
- **Tolerant, per key.** Each value is checked alone: a bad value falls back to its default (`resolveValue` says `bad`) and stays in the file until the user changes that setting. Unknown ids and fields are kept on every write; a file from a newer version is read per key and keeps its version. No setting is ever lost.
- **Project prefs are written as an operation now** (`setProjectPref`, with a minimal Undo and Redo on Ctrl+Z and Ctrl+Shift+Z), before M3 brings the full history. Writing one changes only the `prefs` member; every other byte of `project.json` stays as the user wrote it.
- **No `schemaVersion` bump for `prefs`** (owner decision 1). The member is optional and additive, and older readers keep it untouched, so it is an exception to the format-change rule.
- **A downgrade and back keeps everything** (owner decision, 2026-12-02: "Keep everything, merge"). The v1 file v0.6 or v0.7 writes is migrated onto what it set aside (`settings.json.bad*` as a v2 file) and what it never read (machine.json, state.json): v1 values win where they differ from the defaults v0.6 and v0.7 write (v0.7 adds `safeZonesShowOptional: true`), recent projects merge, and backups are numbered, never overwritten. The alternative, a new name for the v2 user file, was not taken: the spec fixes `settings.json`.
- **Agent access is a field only.** `agent: "allowed" | "ask" | "blocked"`, default `"ask"`. Nothing enforces or shows it yet; the generated doc lists it. Enforcement waits for the MCP design.

## Why now
- Before M3: M3 adds project settings and the operation history. With the registry in place they are declarations and one operation, not new schema fields and dialog code.
- Before drag-dock's safe-zone toggle becomes a setting: "show optional areas" ships there as a remembered field and becomes `kinetic.preview.safeZones.showOptional` here, migrated once, instead of growing the old schema.
- Before extension API 1.0 (ADR 0007): a settings door added after 1.0 would be a breaking change.

## Consequences
- A new setting is one declaration plus its strings keys and tests (CLAUDE.md, "How to add one"). Never a schema field or a hand-built dialog section.
- `settings.json` changes shape once (v1 to v2), with a one-time migration that keeps `settings.v1.json`.
- The registry lives in `shared/`, so main, the UI and later the CLI read the same declarations.

## Update 2026-12-03 (extension reads)
A declaration may say `extensions: "read"`. Extensions read Kinetic's settings through `api.settings.get`, except those with `agent: "blocked"` (the editor command), which stay hidden unless the declaration opts in this way. Details in ADR 0007's Task 14 security review update.


## Update 2026-12-17 (read-only files, file kinds)
A settings, machine or state file that isn't writable (read-only) is never written over, the rule project files already follow (`replaceIfUnchanged`): the write is refused at once on macOS, Linux and Windows alike (`writeTextAtomic` checks write access first), the change stays in memory, and the failed save is told as any other. Before, macOS and Linux replaced the file through the rename and Windows retried for about 2 s, then failed. The stores read only a regular file of at most 64 MiB (`readStoreFile`); a FIFO, a device or a larger file counts as unreadable. Break-it review #78.
