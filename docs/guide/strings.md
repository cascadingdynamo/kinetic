# Strings: where UI text lives

Every word the app window shows comes from one strings file per language. How the words are written is [copy.md](copy.md); this guide is the file and its format.

## The files
- `apps/desktop/src/shared/strings/en.ts` is the only English source: a flat object of entries, `as const satisfies Record<string, StringEntry>`.
- `apps/desktop/src/shared/strings/index.ts` is what code imports: `t`, `userText`, `setLocale`, `currentLocale`, `formatMessage`, `MessageError`, and the types `StringKey`, `SlotOf` (the slot of a key), `Slot`, `StringEntry`, `UiText`, `Values`.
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
- A key the current language lacks, or whose text there does not parse or format, falls back to English. A key English lacks too (an extension's typo) throws in dev and test builds and shows as the key itself in the builds `npm run package` makes.
- `setLocale(code, table)` switches language: `table` maps keys to that language's texts; `null`, or a malformed language tag, means English. Locale text is formatted with that language's number and plural rules.

## Placeholders, numbers and plurals
The formatter is a small ICU subset (`apps/desktop/src/shared/strings/format.ts`, no dependency):
- `{project}`: a value, named for what it holds (never `{0}`). A number value is formatted for the language.
- `{frame, number}`: a number with the language's separators (`Intl.NumberFormat`).
- `{count, plural, =0 {No clips} one {# clip} other {# clips}}`: `=N` wins, then the language's plural category (`Intl.PluralRules`: `zero`, `one`, `two`, `few`, `many`), then `other`, which is required. `#` is the number. A plural inside a plural is refused; write two plurals side by side.
- Quoting: an apostrophe before a brace starts quoted text, so `'{file}'` prints `{file}`. Inside a plural branch the same goes for `#`: `'#'` prints `#`, not the number. `''` prints one apostrophe. A lone apostrophe (`Couldn't`) stays as is.
- Trap: outside a plural `'#` is not a quote, so in `Track '#'{n}` the second apostrophe quotes the brace and the text prints `Track '#{n}`. Write `Track #{n}`.
- No `select`: a language that needs gender or other variants can't express it yet.
- Bad syntax always throws `MessageError`; `checkMessage(text)` parses without formatting and returns the placeholder names (quoted braces are text).
- A missing value, or a non-number value for `number` or `plural`, throws in dev and test builds and under vitest. In the builds `npm run package` makes it prints its placeholder (`{project}`) instead, and `t` never throws. The switch is the build constant `__KINETIC_STRICT_STRINGS__` (`apps/desktop/build-defines.mjs`), never the environment.

## Adding a key
1. Add the entry to the English file with its slot and note, worded by [copy.md](copy.md).
2. Use it through `t`. Never build text with `+`, template literals or `join`; never pick a plural ending in code.
