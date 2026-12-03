# Strings: where UI text lives

Every word the app window shows comes from one strings file per language. How the words are written is [copy.md](copy.md); this guide is the file and its format.

## The files
- `apps/desktop/src/shared/strings/en.ts` is the only English source: a flat object of entries, `as const satisfies Record<string, StringEntry>`.
- `apps/desktop/src/shared/strings/index.ts` is what code imports: `t`, `userText`, `setLocale`, `currentLocale`, `formatMessage`, `MessageError`, and the types `StringKey`, `SlotOf` (the slot of a key), `Slot`, `StringEntry`, `UiText`, `Values`.
- `apps/desktop/src/shared/strings/locales/<code>.json`: one file per other language (none ship yet); see [Adding a language](#adding-a-language).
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

## From an extension
An extension's text goes through `kineticApi` (0.4.0; contract `apps/desktop/test/contract/strings.contract.test.ts`). A panel's and a command's `title` and a toast take only `ApiText`, which `api.t` returns. `ApiText` has a mark of its own: a kit text prop of any slot takes it (an extension's entry names its own slot), and Kinetic's text of one slot is not `ApiText`, so it can't pass as another slot ([look.md](look.md#text)).
- **In-tree** extensions (`apps/desktop/src/ui/extensions/<name>/`) keep their keys in `apps/desktop/src/shared/strings/en.ts` under their owner id (`check-count.status.both`, `sandbox-status.label`), so the copy lint, the key-usage check and the language files cover them like any key, and read them with `api.t`.
- **Others** register theirs: `api.registerStrings("en", { "<owner>.<key>": { text, slot, note } })`. Keys start with `<owner>.` and never replace a key Kinetic or the owner already has. Each English entry must pass `lintEntry` (no opt-outs; quoted names may be Kinetic's labels and titles or the owner's), or the call throws listing every finding (key, rule, message) and registers none of them. English comes first: another language (`api.registerStrings("de", …)`, a code like the locale files') may hold only the owner's English keys, with English's placeholders (`lintLocale`). The unregister function takes that call's entries away.
- **Limits:** at most 2000 keys per language and owner; a text or a note over 1000 characters is refused before the lint runs.
- **Shown text is checked:** a toast and a panel's or command's title must be a text the owner's own `api.t` returned (the host remembers them), or the call throws. This guards against accidental literals and keeps an extension's wording reviewed and translatable (with `no-words`, an entry can't be a bare `{msg}` that passes any text through); it is not a security boundary: an extension's panel is its own React component and can render anything.
- `api.t(key, values)` reads only keys starting with `<owner>.`, any other throws. It uses the owner's text in the current language, then the owner's English, then Kinetic's own strings (where in-tree keys and their translations live), with the same fallbacks as `t`.

## Adding a language
Adding a language is adding a file: no code changes.
1. Create `apps/desktop/src/shared/strings/locales/<code>.json`, a flat JSON object of English keys to texts: `{ "settings.section.appearance": "Darstellung" }`. The code is a language code: two or three lower-case letters, optionally a dash and a two-letter region (`de`, `fil`, `pt-BR`); a file with any other name is ignored. Keys the file leaves out show in English.
2. Translate from each English entry's `note`. Keep its placeholder names; quoted braces (`'{file}'`) stay quoted. A plain `{name}` stays plain, since English may pass it a word; a `{n, number}` and a `{n, plural, …}` both take a number, so either may stand for the other. A plural lists every form the language uses for counts (Polish: `one`, `few`, `many`, `other`), or only `other` when the words are the same for every count.
3. `npm run test` runs the lint on every file in the folder (`apps/desktop/test/unit/strings-lint.test.ts`). There is no `select`: a translation that needs gender or other variants can't use it, and a text that tries does not parse, so that key shows in English.

How it loads:
- `apps/desktop/build.mjs` copies the folder's `.json` files into the build's locales folder, next to the main bundle (`apps/desktop/build-locales.mjs`, emptying it first, so a removed language goes); the packages ship it with the rest of the build.
- Main (`apps/desktop/src/main/locales.ts`) lists the files (`listLocales`, English always) and loads one (`loadLocale`): null for English (built in), a code of another shape (so nothing outside the folder is read), a missing file, a file over 1 MiB, invalid JSON, or a value that isn't text. The page reaches them through `window.kinetic.strings.locales()` and `.load(code)`. Integration tests point main at `apps/desktop/test/fixtures/locales/` (`launchApp({ localesDir })`), honoured only with the test hooks.
- The language setting, `kinetic.appearance.language`, offers English plus each file, each named in its own language (`languageName`, from `Intl.DisplayNames`: "Deutsch", "polski"). These names are not strings keys, so no language file can rename another language.
- The page chooses the language once, after the settings load and before the first render (`loadLanguage` in `apps/desktop/src/ui/settings/language.ts`), so the first frame is in it; a change applies after a restart. A stored language whose file is gone or can't be used gives English and one toast, `settings.notice.languageUnavailable`; the setting keeps the choice. If main hasn't answered both calls within 3 s in all, the page renders in English for that session. Before use, the page drops the texts `lintLocale` refuses (a key English lacks, an empty text, other placeholders) and logs their keys to the diagnostics log, so a damaged or hand-edited file shows English for those keys, never a raw `{name}`.

## The copy lint
`apps/desktop/src/shared/strings/lint.ts` turns [copy.md](copy.md) into checks. A unit test (`apps/desktop/test/unit/strings-lint.test.ts`) runs it over the English file, which must pass with no findings, and over the 30 copy exemplars the owner approved, so a rule change that would reject the owner's own wording fails there first. `lintEntry(key, entry)` checks one entry; `lintLocale(code, table, en)` checks a language file.
- **Rules:** `empty` (no text), `banned` and `avoid` (the word lists, plus per-slot lists in `SLOT_AVOID`: "Toggle" starting a menu item, "you"/"your" in names), `length` (characters per slot), `words` (menu items 1 to 4, empty titles 2 to 4), `sentences` (a tooltip is one sentence at most; "e.g." and "i.e." end no sentence), `case` (Title Case or sentence case by slot), `quotes` (a name, one placeholder or plain words, is quoted with “ ”, never straight quotes; console text and text showing a command line (a `--flag`, or a command and a `-x` flag or `+{line}` at the start or after a colon: `kate -l "{line}"`, `nvim +{line} "{file}"`) may use straight quotes, and so may an argument such as `"{file}:{line}"`), `ellipsis` (`...` never; `…` only at the end of a menu item or button; a dialog title is the command without it), `period` (none on toasts, status, console text and names: menu items, buttons, labels, titles, accessible names, empty titles; always on both halves of an error; a confirmation ends with ?), `button-verb` (a button starts with a known verb, or is "Done" alone; never "OK", "Yes" or "Submit"), `note` (never empty), `placeholders` (the text parses; the parser refuses a numbered placeholder such as `{0}`), `no-words` (an entry has a letter of its own besides its placeholders: `{msg}` or `{a}: {b}` alone would show any text unreviewed; `lintLocale` refuses a translation that is one bare placeholder, such as `{msg}`, where English has words; a translation may still join placeholders with punctuation only, as Japanese `{second}、{first}。` does).
- **What it reads:** the text as shown. Every number and plural placeholder takes a set of sample numbers, in every combination with the others (up to 1000 combinations), through the formatter: so each plural branch is checked, and two plurals side by side are checked branch against branch, and a text placeholder counts as its `{name}`: one word, skipped by the case rules. File names (project.json) and numbers have no case; units (`UNITS`: fps, px, ms) stay lower case even in Title Case ("Export at 24 fps"). An all-caps word is an acronym and keeps its case, in Title Case and sentence case alike ("MS Paint", "Shows the PDF report."), when it has 2 to 5 letters and at most one vowel (PDF, GIF, HEVC) or is listed in `ACRONYMS` (AI, API, UUID, EXIF); any other all-caps word is shouting and fails sentence case ("IMPORTANT", "READ"), except the units in `UNITS_IN_CAPS` that people write in capitals by habit: "Target FPS" is asked to be "Target fps".
- **Sentence case** allows capitals on the first word, after a full stop or question mark, on the proper nouns in `PROPER_NOUNS`, on key names (`KEY_NAMES`: Shift, Ctrl, Alt, Cmd, Esc, Escape, Tab, Enter, Return, Space, Delete, Backspace, Home, End, PageUp, PageDown, F1–F12 and the arrow keys) in a key context only: a shortcut ("Ctrl+K", "Space+Drag"), a list after press, hold (down), release, tap, hit, use or with ("Press Delete or Backspace", "Drag with Alt", "Press J, K or L"), a list after "keys" ("the arrow keys or Space"), before "key", "held" or a colon ("the Tab key", "with Ctrl held", "Shift: off"); elsewhere "Delete" is a word, and on any label or title of the English file quoted in the text ("Check Editor Command in Settings.").
- **Other languages** get only `unknown-key`, `empty`, `placeholders` and `plural-forms`: each text must be non-empty and use exactly the English entry's placeholder names (a quoted `'{file}'` is text, not a placeholder), each taking what English gives it (a plain value stays plain; `number` and `plural` both take a number); a plural with any form besides `other` must have every form `Intl.PluralRules` gives the language for the counts 0 to 1000. Case, ellipsis, length and the English word lists are English-only.
- **Changing a rule:** every cap and list is exported data at the top of the lint file (`SLOT_CAPS`, `WORD_RANGE`, `BANNED`, `AVOID`, `SLOT_AVOID`, `SMALL_WORDS`, `UNITS`, `UNITS_IN_CAPS`, `ACRONYMS`, `PROPER_NOUNS`, `KEY_NAMES`, `BUTTON_VERBS`, `TITLE_SLOTS`, `SENTENCE_SLOTS`). Change it there, never in a test; the exemplar test says whether the owner's wording still passes.
- **Opt-outs:** `LINT_OPT_OUTS` lets one key break one rule (only that rule: the others still run), with a reason. Each holds `no-words` for a message that only joins reviewed words, so a language can change the punctuation or the order: `app.error.toast` (`{what} {fix}`), `kit.iconButton.named` (`{label}: {value}`), `kit.tooltip.shortcut` (`{name} ({shortcut})`), and the Live Checks row names `checks.row.name` and `checks.row.nameWhere`. An extension's entries get no opt-outs. A stale entry (no such key, or the rule no longer fires) or one without a reason fails the test, so the list only shrinks.

## The literal-text guard
`apps/desktop/test/unit/strings-literals.test.ts` reads every script and stylesheet under `apps/desktop/src/ui` with the look guards' scanner (`apps/desktop/test/unit/look-scan.ts`) and fails on text written in code:
- **JSX text** (`jsxTexts`): words between tags, a run split over lines counted once, text after a value (`{count} clips`), and string or template literals that are children (`{"Save"}`, `` {`Saved ${n}`} ``, `{"Frame " + n}`, `{n + " clips"}`, the branches of `{on ? "On" : "Off"}`). A shortcut written out (`<Kbd>Ctrl+K</Kbd>`) counts: it comes from the command's definition.
- **Text props, keys and calls** (`textLiterals`):
  - JSX attributes (`TEXT_PROPS`): `title`, `aria-label`, `aria-valuetext`, `aria-description`, `aria-roledescription`, `aria-placeholder` (and their camelCase forms), `placeholder`, `label`, `hint`, `tooltip`, `alt`, `legend`, `heading`, `children`, `text`, `content`, `valueText` (a function's literals too: `` valueText={(v) => `${v} percent`} ``);
  - object keys: the same except `alt` and `content`, plus `description`, `message`, `what` and `fix` (an error's halves) and `disabledReason`, quoted keys included;
  - the first argument of `toast(`, `notice(`, `confirm(`, `alert(`, `fail(`, `notify(` and `setError(` (`api.toast(`, `window.confirm(` too), a value assigned to `textContent`, `innerText` or `document.title`, and a part pushed to `parts`.

  Pieces joined with `+` are read whole. A key-shaped literal is a key only as an object key's value (`title: "settings.section.video"`, a registry entry); in a JSX attribute or a call it would show the raw key, so it is a finding. Not text: a literal compared with `===`, a type argument (`label: Text<"label">`, a kit prop's slot), a `t("…")` argument, and anything inside `console.*(…)` or `appendOutput(…)` (Output log lines stay English).
- **CSS** (`cssTexts`): a `content` with words.
- **Computed keys** (`keyCalls`): `t(key)` or `` t(`a.${b}`) ``. The usage check can't see which key that is. `t?.("a.b")` and `t("a.b" as StringKey)` name their key.
- **Text builders** (`textBuilders`): `.join(` with a non-empty literal separator, `plural(`, `pluralize(` or `count(`, a choice on 1 (`n === 1 ? "" : "s"`, `n === 1 ? "clip" : "clips"`, `n > 1 ? …`), words glued with " · " in a literal (`` `${name} · Kinetic` ``), `toUpperCase`, `toLowerCase` and their locale forms, a `textTransform` style, and in CSS a `text-transform` other than `none`. Write one message with a plural instead, and store text already cased.
- **Known limits** (the sweep checks these by hand; a green guard does not mean a file is done):
  - text in a constant or a function's return value passed on by name;
  - text in a type.

  A command's `category` is not text: it is an id of the `CommandCategory` union, and its names are keys (`menuName` for the menu bar, `groupName` for the palette and the shortcut list, in `apps/desktop/src/ui/commands/registry.ts`), so the guard doesn't read it.
  - an array of words as a child (`{["Save", " ", "file"]}`);
  - a thrown `Error` whose message reaches the user;
  - text built in a variable, and `apps/desktop/src/ui/index.html`.
- **Opt-outs:** `OPT_OUTS` at the top of the test, the look guards' format (`"<path>: <source line>": "<reason>"`, or `{ reason, count }` for identical lines). Only for findings that are not shown text, or not Kinetic's: class lists joined with `" "`, the layout signature, a shortcut's canonical form, case-blind matching, Output log lines and the crash report's log lines (English by design), a saved layout's stored title rewritten by a migration, and an extension module's own `title` (plain text in kineticApi 0.x, read before it has an `api.t`). Each needs its reason, and a stale one fails. Every file is held to zero findings otherwise.
- **Exempt files:** `EXEMPT_FILES`, path and reason: only `apps/desktop/src/ui/look/KitShowcase.tsx` (sample words for the kit snapshots, dev only).

## Words from the main process
Owner decision 3: only what the app window shows is translated. Main sends no words for the window: a failure it reports carries a code, and the page says it from its own keys.
- **Codes:** a `CodedError` (`apps/desktop/src/shared/coded-error.ts`) has a code from a fixed list, a few values (a file name, a program) and its English words. It survives IPC: `ipcCode(e)` (`apps/desktop/src/shared/project-error.ts`) reads the code back, `ipcMessage(e)` gives the English for Output and the diagnostics log. The editor's failures use it (E18: `editorFailureText` in `apps/desktop/src/ui/checks/builtin-sources.ts`).
- **Causes in a reply:** a project that didn't open carries `cause` and `dir` in its `OpenFailure` (E16, the start screen's "Couldn't open {folder}." and what to do); "Show Safe Zones Folder" carries `step` in its `FolderFailure`.
- **English by design:** the command line's output, Output's lines and the copied crash report. Problems from `@kinetic/project` (the messages Live Checks lists) are the project checker's own words and stay English for now.
- Main uses no keys, so the key-usage check reads only `apps/desktop/src/ui` and `apps/desktop/src/shared`.

## The key-usage check
`apps/desktop/test/unit/strings-usage.test.ts` reads every script under `apps/desktop/src/ui` and `apps/desktop/src/shared`. A key is used by a `t("…")` call (`api.t(`, `t?.(` and `t("…" as StringKey)` too) or as a key-shaped value of a text object key (registries keep keys; `t` reads them later). A raw key in a JSX attribute is not a use: the guard reports it. Every used key must be in `en`, and every key in `en` must be used, or listed in `UNUSED_OK` with a reason (today the 12 settings keys, until the settings registry declares them). A stale `UNUSED_OK` entry fails. At run time, a key English lacks throws in dev and test builds (see "Using a string").
