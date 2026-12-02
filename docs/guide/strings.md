# Strings: where UI text lives

Every word the app window shows comes from one strings file per language. How the words are written is [copy.md](copy.md); this guide is the file and its format.

## The files
- `apps/desktop/src/shared/strings/en.ts` is the only English source: a flat object of entries, `as const satisfies Record<string, StringEntry>`.
- `apps/desktop/src/shared/strings/index.ts` is what code imports: `t`, `userText`, `setLocale`, `currentLocale`, `formatMessage`, `MessageError`, and the types `StringKey`, `Slot`, `StringEntry`, `UiText`, `Values`.
- Only what appears in the app window is translated. The CLI, Output log lines and copied crash reports stay English.

## An entry
```ts
"settings.editing.editorCommand.title": {
  text: "Editor Command",
  slot: "label",
  note: "Settings row label: the command line that opens a component file in the user's code editor.",
},
```
- **Key:** dotted, lower-case first letter, for example `settings.output.runsKept.title`. An extension's keys start with its owner id.
- **text:** one ICU message, stored already cased (code never changes case).
- **slot:** where the text goes, which sets its case, length and punctuation (copy.md, Slots): `button`, `menu` (menu items and command names), `label` (field and checkbox labels), `title` (panel and dialog titles, settings sections), `aria` (accessible names of controls), `tooltip` (a tooltip description; a command's tooltip is built from its name and shortcut), `placeholder`, `description` (hints and setting descriptions), `toast`, `emptyTitle`, `emptyHint`, `errorWhat`, `errorFix`, `confirm` (a confirmation's question), `notice`, `status` (words of status badges, used in tooltips and accessible names), `console`.
- **note:** for translators: where the text appears and what each placeholder holds. Never empty.

## Using a string
- `t("settings.output.runsKept.title")` returns the text in the current language as `UiText<slot>`. `t(key, { project: name })` fills placeholders.
- `userText(name)` marks the user's own data (file, clip and project names), shown as is and never translated.
- A key the current language lacks, or whose text there does not parse, falls back to English.
- `setLocale(code, table)` switches language: `table` maps keys to that language's texts; `null` means English.

## Placeholders, numbers and plurals
The formatter is a small ICU subset (`apps/desktop/src/shared/strings/format.ts`, no dependency):
- `{project}`: a value, named for what it holds (never `{0}`). A number value is formatted for the language.
- `{frame, number}`: a number with the language's separators (`Intl.NumberFormat`).
- `{count, plural, =0 {No clips} one {# clip} other {# clips}}`: `=N` wins, then the language's plural category (`Intl.PluralRules`: `zero`, `one`, `two`, `few`, `many`), then `other`, which is required. `#` is the number. A plural inside a plural is refused; write two plurals side by side.
- Quoting: an apostrophe before a brace starts quoted text, so `'{file}'` prints `{file}`. `''` prints one apostrophe. A lone apostrophe (`Couldn't`) stays as is.
- Bad syntax always throws `MessageError`. A missing value throws only when `NODE_ENV` is `test` or `development` (vitest sets `test`); elsewhere, including the app as built, it prints its placeholder (`{project}`) so the UI keeps working.

## Adding a key
1. Add the entry to the English file with its slot and note, worded by [copy.md](copy.md).
2. Use it through `t`. Never build text with `+`, template literals or `join`; never pick a plural ending in code.
