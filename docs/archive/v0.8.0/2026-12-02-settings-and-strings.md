> Historical: shipped in v0.8.0. Current behaviour: see [the settings guide](../../guide/settings.md) and [the strings guide](../../guide/strings.md).

# Settings registry (#22) and strings file (#21) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (the owner's standing choice) to implement this plan task by task. Each task gets a fresh **implementer** subagent, then a separate fresh **reviewer** subagent that checks it against this plan, the spec and the issue comments before the next task starts. A whole-branch review runs at the end: the code-review plugin **plus a security pass** (Task 10 writes `project.json`, Task 11 reads a file the user picks, Task 8 reads locale files). UI tasks load the design skills (interaction-design, frontend-design, accessibility-audit, ux-writing), and the brief to every UI subagent says so. Copy tasks also load ux-writing. Steps use checkbox (`- [ ]`) syntax.

**Risk tiers (owner, 2026-12-02):** High = full adversarial review until clean; Medium = full review plus one re-review; Low = grouped review gate. Reviewers fix trivial items directly.

**Goal:** One settings registry (type, default, scope, validation, agent-access field) with four homes, settings split from state, import/export, a fixed-size Settings dialog with App and Project tabs, an extension door and a generated doc; and one strings file per locale with a copy lint, a literal-text guard, typed text slots in the kit and a sweep that moves all UI text into it.

**Architecture:**
- Pure declarations live in `apps/desktop/src/shared/`: the strings file and formatter (`shared/strings/`) and the setting declarations (`shared/settings/`). Main, UI, the doc generator and tests all read them.
- Main owns the files: `settings.json` (user), `machine.json`, `state.json`, the project's `prefs` member and `<project>/.kinetic/prefs.json` (project-local). Every key is validated and loaded on its own; unknown keys are kept.
- The UI runtime registry (`ui/settings/`) adds extension settings at run time and routes each write by scope. Project writes are the first operation (`setProjectPref`, in `packages/project`), applied through a minimal history with Undo and Redo.
- The literal-text guard is a look-scan guard. The copy lint is a pure function, run as a unit test on the English file and at run time on extension strings.

**Tech Stack:** Electron 45, React 19, zod 4, Vitest 5, TypeScript 7, Biome 2.6, esbuild, dependency-cruiser.

**Spec:**
- `docs/superpowers/specs/2026-12-01-settings-design.md`, especially **Addendum 2** (the first build). Where the body and the addenda differ, the addenda win.
- Issues #22 and #21 **with their comments** (`gh issue view 22 --comments`, `gh issue view 21 --comments`): the owner's decisions.
- The copy style guide `docs/guide/copy.md` (branch `docs/copy-guide`, commit 5ef60f3) and its 30 exemplars. **The owner kept all 30 as proposed (2026-12-02)**; they are copied verbatim in the appendix "Exemplars" at the end of this plan, and the sweep uses them word for word. The guide's rules are the lint's rules (Task 2) and the guard's rules (Task 3).
- The drag-and-dock plan on `origin/drag-dock`, `docs/superpowers/plans/2026-12-02-drag-and-dock.md` (Tasks 7, 13 and 14 there collide with this plan; see Task 13 here).

**Branch:** `settings-strings` from `origin/main` (e9243e1), in `kinetic-worktrees/settings-strings`. PR body: `Closes #22`, `Closes #21` (agent access stays open as its own follow-up; the CLI and MCP setting tools wait for the MCP design).

**The copy guide merges before, or with, the strings work.** Before Task 1: if `origin/main` does not yet contain `docs/guide/copy.md`, merge `origin/docs/copy-guide` into this branch (a merge commit, `chore: merge the copy guide`), so the guide ships in this PR if it has not shipped already. Tasks 1–3 implement its rules.

## The drag-and-dock boundary

**Tasks 1–12 can be built now**, while the drag-and-dock build is in progress. They touch no dock UI, no kit styling, no kit snapshots and not the extension API.

**Task 13 merges `main` after drag-dock has merged to main**, and **Tasks 14–21 come after it**: the extension API bump (0.4.0 on top of drag-dock's 0.3.0), the kit and dialog work (drag-dock changes tokens, `kit.css`, the showcase and the kit snapshots), the safe-zone setting (drag-dock adds the toggle), and the strings sweep of UI files (drag-dock adds and rewrites dock UI files). Do not start Task 13 before `origin/main` contains the drag-dock merge.

## Global Constraints

- **Node:** every Bash call that needs node starts with `export NVM_DIR="$HOME/.nvm"; . "$NVM_DIR/nvm.sh"`.
- **Tests first** in every task (hard rule 5). Integration tests use the test-reliability helpers (`settle()`, `waitFor()`, `expectChange()`); no sleeps; flaky means bug.
- **Layers:** `apps/desktop/src/shared/` and `packages/project/src/` import no `node:*` and no `electron`. Only zod. `npm run arch` passes.
- **Extensions** may import only the API file, their own folder, the kit, the icons and React. In-tree extension text therefore lives in the core strings file under the extension's owner prefix and is read through `api.t`.
- **Setting ids:** `<owner>.<section>.<name>`, matching `/^[a-z][a-z0-9-]*(\.[a-zA-Z0-9-]+){2,}$/`. Kinetic's own owner is `kinetic`. Strings keys: dot-separated, matching `/^[a-z][a-zA-Z0-9-]*(\.[a-zA-Z0-9-]+)+$/`; an extension's keys start with its owner id.
- **Agent access:** every setting has `agent: "allowed" | "ask" | "blocked"`; omitted means `"ask"`. Nothing enforces it in this build, and the dialog does not show it (deferred to the MCP design).
- **Never lose a setting:** unknown ids and unknown top-level fields survive every write; a bad value falls back to its own default only and stays in the file; a newer file version is read per key and never reset.
- **Never change project data silently:** project-scope writes are `setProjectPref` operations, undoable with Ctrl+Z. Writing a pref changes only the `prefs` member of `project.json`; all other bytes stay as they were.
- **UI rules:** no content shifts (fixed dialog size, reserved slots for the changed dot, reset button, badges and error line; stable scrollbar gutters); no AI-default styling; states and counts as badges, words in the tooltip and accessible name; tokens and kit only; the look guards' opt-outs only shrink.
- **Copy rules (#21, `docs/guide/copy.md`):**
  - no literal user-facing text in UI code; every string is one ICU message with **named** placeholders; never `+`, template literals, `join(" · ")`, `count()`/`plural()` helpers or `=== 1 ? "" : "s"`; a brace meant as text is quoted (`'{file}'`); a translator note on every key;
  - **Title Case names things** (menus, menu items, command names, panel names, dialog titles, buttons, field and checkbox labels, accessible names of controls); **sentence case says things** (tooltip descriptions, hints, empty states, errors, toasts, confirmations, status and console text). Strings are stored already cased: code never changes case (no `text-transform`, no `toUpperCase`);
  - a command that needs more input ends in one `…` character, never `...`; a command that only shows a window has none;
  - toasts and status/console lines are fragments with no final period; errors are `{what, fix}`, two short sentences; buttons are verb + object or the verb alone, never "OK", "Yes" or "Submit";
  - banned: `!`, em dash `—`, emoji, "Oops", "Something went wrong", "Successfully", "seamless", "powerful", "Unlock", "Let's"; also rejected (the guide's "avoid" list): "please", "simply", "just", "easily", "Are you sure?", "Click here", an "Error:" prefix, "will show here". **"problem" is not banned** (owner, 2026-12-01);
  - frames first, time second; numerals; "24 fps"; "1920 × 1080"; ranges with an en dash and no spaces (`0–239`).
- **Owner review is remote:** the dialog and the swept copy go to the owner as published artifact pages (laptop browser first).
- **Commits:** Conventional Commits, lowercase subjects, **no attribution lines**. The pre-commit `check:fast` is never skipped. Run the full `npm run check` before each task ends. Push after each task (backup).
- **Docs:** each task that changes code updates its doc in the same commit (doc-touch rule). New guides: `docs/guide/settings.md` and `docs/guide/strings.md`, both added to `docs/doc-map.json` (desktop area) and linked from `docs/README.md`.

## Review Focus

1. **Migration losing something.** A real v0.6.0 `settings.json` (window on a second display, 10 recent folders, `lastProject`, `uiScale` 1.25, an editor command, a saved layout, two user presets, `dismissedCompactHint`, drag-dock's `safeZonesShowOptional: false`, and a key no build knows) must come out with every value in its new home. A crash between the new files and the final rename must leave a file that migrates again. Task 5 pins it with a fixture.
2. **A shared file that runs code.** The editor command is a command line Kinetic runs. It is a machine setting with `agent: "blocked"`, it is never exported, and an imported file that carries it (from someone else, or crafted) is skipped with a reason. Task 11.
3. **`project.json` writes.** Hand-written formatting (tabs, CRLF, key order, comments are not JSON so none) survives byte for byte outside `prefs`; a file with errors is refused with a reason; a hand edit between Kinetic's read and write is not lost; Undo after an outside edit sets the old value, not the old file. Tasks 9 and 10.
4. **Content shifts in the dialog.** Switching App and Project, typing in search, an invalid value's error line, the changed dot appearing, the reset slot, and a section's badge count changing must leave every row's rect and the dialog's rect unchanged, at 1280×800 and 2259×1271. Tasks 16 and 17.
5. **The guard missing text.** A template literal with words, `{"Save"}` as a JSX child, `aria-label={"x"}`, `"Open " + name`, text split over lines, text after a `{value}` in JSX, and a computed `t(key)` must each be found. Task 3.

Also pinned (lower likelihood): Ctrl+Z inside a text field edits the text, not the project (Task 10); a language whose file was removed falls back to English with one notice (Task 8); an extension turned off keeps its stored values (Task 14).

---

## Before drag-dock merges

### Task 1: The strings file and the message formatter

**Files:**
- Create: `apps/desktop/src/shared/strings/types.ts`, `apps/desktop/src/shared/strings/en.ts`, `apps/desktop/src/shared/strings/format.ts`, `apps/desktop/src/shared/strings/index.ts`
- Create: `docs/guide/strings.md` (the file format, keys, slots, notes, placeholders and plurals, how to add a key; link from `docs/README.md`, add to the doc map)
- Test: `apps/desktop/test/unit/strings-format.test.ts`

**Interfaces:**
- Produces:
  - `type Slot = "button" | "menu" | "label" | "title" | "aria" | "tooltip" | "placeholder" | "description" | "toast" | "emptyTitle" | "emptyHint" | "errorWhat" | "errorFix" | "confirm" | "notice" | "status" | "console"` (the guide's slots: `menu` = menu items and command names; `label` = field and checkbox labels; `title` = panel and dialog titles; `aria` = accessible names of controls; `tooltip` = a tooltip **description** (a command's tooltip is its name plus shortcut, built from the command); `description` = hints and setting descriptions; `confirm` = a confirmation's question; `status` = status-bar words, which live in tooltips and accessible names of badges)
  - `interface StringEntry { text: string; slot: Slot; note: string }`
  - `en` in `en.ts`: `export const en = { ... } as const satisfies Record<string, StringEntry>` (the only English source; keys flat and dotted). It starts with the keys Tasks 4–12 need.
  - `type StringKey = keyof typeof en`; `type SlotOf<K extends StringKey> = (typeof en)[K]["slot"]`
  - `type UiText<S extends Slot | "data" = Slot | "data"> = string & { readonly __uiText: S }`
  - `type Values = Record<string, string | number>`
  - `formatMessage(pattern: string, values: Values, locale: string): string` (throws `MessageError` on a missing value or bad syntax). Supports `{name}`, `{n, number}` (through `Intl.NumberFormat(locale)`), `{n, plural, =N {…} one {…} other {…}}` with `#`, and ICU apostrophe quoting: `'{file}'` prints `{file}`, `''` prints one `'`; a lone apostrophe in text (`Couldn't`) stays as is.
  - `t<K extends StringKey>(key: K, values?: Values): UiText<SlotOf<K>>`
  - `userText(s: string): UiText<"data">` (the user's own data: file, clip and project names; never translated)
  - `setLocale(code: string, table: Partial<Record<string, string>> | null): void` (null means English); `currentLocale(): string`

- [ ] **Step 1: Write the failing tests**
  - `formatMessage("Open {name}", { name: "Intro" }, "en")` → `"Open Intro"`.
  - `{count, plural, =0 {No clips} one {# clip} other {# clips}}` with 0, 1, 2 → `"No clips"`, `"1 clip"`, `"2 clips"`; plural categories come from `Intl.PluralRules(locale)`, so with locale `"pl"` and an `few` branch, 3 picks `few`.
  - A missing value throws `MessageError` naming the placeholder; an unbalanced brace throws.
  - Quoting: `"Kinetic fills in '{file}' and '{line}'."` with no values → `"Kinetic fills in {file} and {line}."` (exemplar E29); `"Couldn't open {folder}."` keeps its apostrophe; `"It''s"` → `"It's"`.
  - `"Frame {frame, number}, {time}"` with `frame: 1200` and locale `en` → `"Frame 1,200, 0:50"`-style output from `Intl.NumberFormat` (exemplar E10; assert against `new Intl.NumberFormat("en").format(1200)`, not a hard-coded separator).
  - `t` returns the English text; after `setLocale("xx", { "<a key>": "Xx" })` it returns `"Xx"` for that key and English for a key the table lacks; `setLocale("en", null)` restores.
  - In production mode (`process.env.NODE_ENV === "production"` stubbed), a missing value renders `{name}` instead of throwing.
  - Every `en` entry has a non-empty `note` (the lint in Task 2 checks the rest).
- [ ] **Step 2: Run** `npx vitest run apps/desktop/test/unit/strings-format.test.ts` → FAIL (modules missing).
- [ ] **Step 3: Implement.** A small hand-written parser for the forms above; no new dependency. Nested plural inside plural is not supported (throw).
- [ ] **Step 4: Run** the test → PASS; then the full `npm run check`.
- [ ] **Step 5: Commit** `feat(strings): one strings file and an icu-style formatter`.

### Task 2: The copy lint on the strings file

**Files:**
- Create: `apps/desktop/src/shared/strings/lint.ts`
- Modify: `docs/guide/strings.md` (the rules and how to change a cap or a list)
- Test: `apps/desktop/test/unit/strings-lint.test.ts`

**Interfaces:**
- Consumes: `StringEntry`, `Slot`, `en` (Task 1).
- Produces:
  - `interface LintFinding { key: string; rule: "banned" | "avoid" | "length" | "words" | "case" | "ellipsis" | "period" | "button-verb" | "note" | "placeholders" | "unknown-key"; message: string }`
  - `lintEntry(key: string, entry: StringEntry): LintFinding[]`
  - `lintLocale(code: string, table: Record<string, string>, base: Record<string, StringEntry>): LintFinding[]` (unknown keys; placeholder names must equal the English entry's; the case, ellipsis and English word rules are **not** run on other languages)
  - `titleCase(text: string): string` (the guide's rule, for the check and for the lint's message)
  - Exported data, the single place to change a rule: `TITLE_SLOTS`, `SENTENCE_SLOTS`, `SLOT_CAPS: Record<Slot, number>`, `WORD_RANGE: Partial<Record<Slot, [number, number]>>`, `BANNED: { pattern: RegExp; why: string }[]`, `AVOID: { pattern: RegExp; why: string }[]`, `SMALL_WORDS: string[]`, `PROPER_NOUNS: string[]`, `BUTTON_VERBS: string[]`, `LINT_OPT_OUTS: Record<string /* key */, { rule: LintFinding["rule"]; reason: string }>` (same count-free idea as the look guards: a stale entry fails).

Values (from `docs/guide/copy.md`; caps are proposals the reviewer may tune):
- `TITLE_SLOTS`: menu, button, label, title, aria. `SENTENCE_SLOTS`: tooltip, description, placeholder, emptyTitle, emptyHint, errorWhat, errorFix, toast, confirm, notice, status, console.
- Title Case: every word capitalised except `SMALL_WORDS` (a, an, the, and, or, nor, but, to, of, in, on, at, by, for, as, via, with, from) when they are not first or last; placeholders (`{…}`) and quoted names (`“…”`) are skipped. `"Go to Frame…"`, `"Save Layout Preset…"`, `"Don't Ask Again"` pass; `"Open settings"` fails. Sentence case: first letter capital (or a placeholder or number first), and no other capitalised word except `PROPER_NOUNS`, setting and panel names quoted from a label (match against every `label`/`title` entry's text), and the first word after `. `.
- `SLOT_CAPS` (characters): button 24, menu 32, label 32, title 40, aria 48, placeholder 40, emptyTitle 32, emptyHint 72, errorWhat 72, errorFix 72, toast 64, confirm 64, tooltip 80, status 80, description 120, notice 120, console 200. `WORD_RANGE`: menu [1, 4] and emptyTitle [2, 4] (placeholders count as one word; `…` is not a word).
- `ellipsis`: `...` (three dots) fails in every slot; `…` is allowed only at the end of `menu` and `button` entries. Not `title`: copy.md says a dialog's title is the command without the ellipsis, and the guide wins (Task 2 review, I2).
- `period`: `toast`, `status`, `console` and `menu` entries must not end with `.`; `errorWhat` and `errorFix` must end with `.`.
- `BANNED`: `!`, `—`, `\p{Extended_Pictographic}`, `/\boops\b/i`, `/something went wrong/i`, `/\bsuccessfully\b/i`, `/\bseamless(ly)?\b/i`, `/\bpowerful\b/i`, `/\blet['’]s\b/i`, `/\bunlock(s|ed|ing)?\b/i`. `AVOID`: `/\bplease\b/i`, `/\bsimply\b/i`, `/\bjust\b/i`, `/\beasily\b/i`, `/are you sure/i`, `/click here/i`, `/^error:/i`, `/will (show|appear) here/i`.
- `PROPER_NOUNS`: Kinetic, Kate, VS Code, TikTok, Reels, Shorts, YouTube, Instagram, Live Checks, Output, Preview, Timeline, Inspector, Settings, Windows, Linux, JSON, MP4, ID.
- `BUTTON_VERBS` (a button's first word): Open, Close, Save, Copy, Reset, Show, Hide, Choose, Export, Import, Undo, Redo, Try, Reload, Reopen, Replace, Remove, Keep, Add, Move, Rename, Delete, Render, Play, Pause, Stop, Clear, Report, Restore, Use, Apply, Locate, Go, Cancel; plus `Done` alone. "OK", "Yes" and "Submit" always fail.

- [ ] **Step 1: Write the failing tests**
  - Each `BANNED` and `AVOID` pattern fails with its rule and `why`; `"Fix the problem in project.json."` passes (**"problem" is allowed**).
  - Case: menu `"Open settings"` fails `case`, `"Open Settings"` and `"Go to Frame…"` pass; label `"Interface Size"` passes, `"Interface size"` fails; toast `"Layout “{name}” saved"` passes, `"Layout Saved"` fails; empty title `"No project open"` passes; errorFix `"Check Editor Command in Settings."` passes (quoted label and proper noun).
  - Length: a `button` of 25 characters fails; 24 passes; every slot has a cap. Words: menu `"Stop and Return to Start Point"` (6 words) fails `words`; emptyTitle `"Empty"` fails.
  - Ellipsis: `"Open Project..."` fails; `"Open Project…"` passes as menu, fails as toast.
  - Period: toast `"Layout saved."` fails; errorWhat `"Couldn't open {folder}"` fails; `"Couldn't open {folder}."` passes.
  - Buttons: `"OK"` and `"Submit"` fail; `"Reopen {project}"`, `"Show Diagnostics Folder"`, `"Done"` pass.
  - Empty `note` fails `note`. A stale `LINT_OPT_OUTS` entry fails.
  - `lintLocale`: unknown key fails; `{name}` in English but `{nom}` in the locale fails `placeholders`; a quoted `'{file}'` is text, not a placeholder.
  - **All 30 exemplars** (appendix) as entries with their slots pass the lint (a fixture table in the test, so a rule change that would reject the owner's own wording fails here first).
  - **The real file:** `Object.entries(en).flatMap(([k, e]) => lintEntry(k, e))` equals `[]`.
- [ ] **Step 2: Run** `npx vitest run apps/desktop/test/unit/strings-lint.test.ts` → FAIL.
- [ ] **Step 3: Implement** `lint.ts` with the data above.
- [ ] **Step 4: Run** → PASS; full `npm run check`.
- [ ] **Step 5: Commit** `feat(strings): copy lint from the copy style guide`.

### Task 3: The literal-text guard and the key-usage check

Built on the look-scan scanner, with the same count-aware listed opt-outs. Enforced, in this build, on an `ENFORCED` list of folders that grows with the sweep (Tasks 19–20 end with the whole of `src/ui`).

**Files:**
- Modify: `apps/desktop/test/unit/look-scan.ts` (add `jsxTexts`, `textLiterals`, `keyCalls`)
- Create: `apps/desktop/test/unit/strings-literals.test.ts` (the guard, its `OPT_OUTS`, `EXEMPT_FILES` and `ENFORCED`)
- Create: `apps/desktop/test/unit/strings-usage.test.ts` (every used key exists; no unused keys)
- Modify: `docs/guide/look.md` (a short "Text" guard section linking to strings.md), `docs/guide/strings.md` (the guard, its opt-outs, the exempt files)

**Interfaces:**
- Consumes: `uiSources`, `stripComments`, `decodeJs`, `joinStrings`, `finding`, `checkOptOuts` (existing look-scan); `en` (Task 1).
- Produces (look-scan):
  - `jsxTexts(src: string): { line: string; text: string }[]`: text between JSX tags, and string or template literals that are JSX children (`{"Save"}`, `` {`Save ${n}`} ``).
  - `textLiterals(src: string): { line: string; text: string }[]`: string/template literals passed as `title`, `aria-label`, `ariaLabel`, `placeholder`, `label`, `hint`, `tooltip`, `alt`, `legend` props or object keys `title:`, `label:`, `description:`, `message:`; and the first argument of `toast(` / `.toast(`. Literals joined with `+` or template parts are read whole (`joinStrings`).
  - `keyCalls(src: string): { line: string; key: string | null }[]`: every `t(` / `api.t(` call; `key` is null when the argument is not a single string literal.
  - `textBuilders(src: string): { line: string; what: string }[]`: code that builds or re-cases text instead of using one message: `.join(` with a literal separator (`" · "`, `", "`, `" "`), calls named `plural`, `pluralize` or `count` that return text, the `=== 1 ? "" : "s"` family, `.toUpperCase(` / `.toLocaleUpperCase(` on text, and in CSS under `src/ui` a `text-transform` other than `none`.
  - A literal "has text" when it contains a letter and is not key-shaped (the key regex in Global Constraints). Key-shaped literals are allowed in the props above (registry titles are keys).
- Guard file constants: `ENFORCED: string[]` (folders under `src/ui`, starts as `["settings/", "strings/"]` plus any file Tasks 6–12 create), `EXEMPT_FILES: Record<string, string>` (file → reason; starts with `look/KitShowcase.tsx`: "demo text for the kit snapshots, dev only, wraps it in userText"), `OPT_OUTS: Record<string, OptOut>`.
- **As built (Task 3):** `ENFORCED` became its inverse, `NOT_YET_SWEPT: Record<string, number>`: each file that still shows literals with its exact count of findings (201 in 38 files). Why: neither `src/ui/settings/` nor `src/ui/strings/` existed, so "ENFORCED paths exist" could not pass, and an allow-list leaves every unlisted file unguarded, while the count list guards every file from the start: new files (Tasks 6–12 included) are held to zero automatically, and a listed file can't gain a literal. Tasks 19 and 20 delete entries instead of adding to `ENFORCED`; Task 20 removes the list. Non-text findings (class lists joined with `" "`, the layout signature, shortcut forms) are `OPT_OUTS` with reasons. `UNUSED_OK` holds the 12 seeded keys until Task 4 declares them. After the Task 3 review the guard also reads the `aria-*` text attributes, `heading`, `children`, `text`, `content`, `valueText`, `category:` (the menu names), `confirm(`/`alert(`/`fail(`/`notify(`/`setError(`, `textContent`/`document.title`, `parts.push(`, CSS `content`, `+` joins as children, word choices on 1, " · " glue, `toLowerCase` and `textTransform`; a raw key in a JSX attribute is a finding; Output and crash-report log lines are opt-outs. `NOT_YET_SWEPT` is 249 findings in 37 files.

- [ ] **Step 1: Write the failing tests.** Fixture sources as inline strings, each giving exactly one finding:
  - `<p>Save the file</p>`; `<p>{"Save"}</p>`; `` <p>{`Saved ${n}`}</p> ``; `<p>{count} clips</p>`; text split over two JSX lines; `aria-label={"Close"}`; `title="Open"`; `{ label: "Interface size" }`; `toast("Saved.")`; `api.toast("Hi")`; `"Open " + name` as a `title`.
  - No finding for: `title={t("app.open")}`, `title="kinetic.appearance.uiScale"` (key-shaped), `className="k-x"`, `<p>{name}</p>`, `aria-label={label}`.
  - `<Kbd>Ctrl+K</Kbd>` is a finding (a shortcut shown in the UI comes from the command's definition, not a literal).
  - `keyCalls`: `t(\`a.${b}\`)` and `t(key)` give `key: null` and fail the guard ("dynamic key") unless opted out.
  - `textBuilders`: `parts.join(" · ")`, `` `${n} error${n === 1 ? "" : "s"}` ``, `count(errors, "error")`, `title.toUpperCase()` and `text-transform: uppercase` each give one finding; `ids.join(",")` inside a non-text context such as a cache key is a finding too and needs a listed opt-out with its reason (the scan cannot tell; keep such cases rare).
  - Guard over the real tree: findings in `ENFORCED` folders against `OPT_OUTS` → `unlisted`, `stale`, `noReason` all `[]`; every `EXEMPT_FILES` path exists and has a reason; `ENFORCED` paths exist.
  - Usage: every key from `keyCalls` and every key-shaped literal in the props above, across `src/ui` and `src/shared`, is a key of `en`; every key of `en` is used somewhere (or listed in `UNUSED_OK` with a reason, e.g. keys only a test locale uses: none expected).
- [ ] **Step 2: Run** `npx vitest run apps/desktop/test/unit/strings-literals.test.ts apps/desktop/test/unit/strings-usage.test.ts` → FAIL.
- [ ] **Step 3: Implement** the three scanners (text-based, like the other guards; a small state machine for JSX: after an opening or closing tag's `>`, collect up to the next `<` or `{`) and the two tests.
- [ ] **Step 4: Run** → PASS; full `npm run check`.
- [ ] **Step 5: Commit** `test(strings): guard against literal ui text and unused or missing keys`.

### Task 4: The settings registry core

**Files:**
- Create: `apps/desktop/src/shared/settings/types.ts`, `apps/desktop/src/shared/settings/define.ts`, `apps/desktop/src/shared/settings/core.ts`
- Create: `docs/decisions/0009-settings-registry.md` (copy the 0001 template: one registry; four homes; settings vs state; tolerant per-key files; project pref writes as an operation now; `prefs` in `project.json` without a `schemaVersion` bump, because older readers keep the optional member untouched (owner decision 1); agent field only; `kind` as the serializable declaration; why before M3 and before drag-dock's safe-zone toggle becomes a setting)
- Create: `docs/guide/settings.md` (scopes and files, how to add a setting, state vs settings); doc map and `docs/README.md`
- Modify: `CLAUDE.md` extension-points table and "How to add one": **New setting → Settings registry** (`defineSetting` in `apps/desktop/src/shared/settings/core.ts`, or `api.registerSetting` in an extension; never a field in a schema or a hand-built dialog section; test default, invalid value rejected, reset, listed in the generated doc) and **New UI text → strings file** (a key in `apps/desktop/src/shared/strings/en.ts` with slot and note; never a literal)
- Modify: `apps/desktop/src/shared/strings/en.ts` (titles and descriptions of the core settings and sections)
- Test: `apps/desktop/test/unit/settings-registry.test.ts`

**Interfaces:**
- Consumes: `StringKey` (Task 1).
- Produces (`types.ts`, `define.ts`):
  - `type Scope = "user" | "machine" | "project" | "project-local"`; `type AgentAccess = "allowed" | "ask" | "blocked"`; `type Tab = "app" | "project"`
  - `type SettingKind = { type: "boolean" } | { type: "number"; min: number; max: number; step: number; unit?: "%" | "MB" } | { type: "enum"; options: readonly { value: string; title: string }[] } | { type: "string"; maxLength: number } | { type: "json" }` (`json` has no control: shown nowhere, exported if user scope)
  - `interface SettingDef<T = unknown> { id: string; section: string; scope: Scope; kind: SettingKind; default: T; title: string; description?: string; keywords?: readonly string[]; check?: (v: T) => string | undefined /* returns a strings key for the error line */; applies?: "live" | "restart"; agent?: AgentAccess; since: string; schema?: z.ZodType<T> /* only for json */ }`
  - `interface SectionDef { id: string; title: string; tab: Tab; order: number }`
  - `defineSetting<T>(def: SettingDef<T>): SettingDef<T>` (throws on a bad id, a default that fails its own schema or check, a `json` kind without a schema)
  - `schemaOf(def: SettingDef): z.ZodType` (from `kind`, plus `check`)
  - `resolveValue<T>(def: SettingDef<T>, raw: unknown, present: boolean): { value: T; bad: boolean }` (absent → default, not bad; invalid → default, bad)
  - `agentAccessOf(def: SettingDef): AgentAccess` (`def.agent ?? "ask"`)
  - `ownerOf(id: string): string`
- Produces (`core.ts`): `CORE_SECTIONS: SectionDef[]` (`appearance`, `editing`, `output` on the App tab; `video` on the Project tab) and `CORE_SETTINGS: SettingDef[]`:

| id | scope | kind | default | applies | agent |
|---|---|---|---|---|---|
| `kinetic.appearance.uiScale` | user | number 0.8–2, step 0.05, unit % | 1 | live | allowed |
| `kinetic.appearance.language` | user | enum, options filled at run time from the locales (Task 8) | `"en"` | restart | allowed |
| `kinetic.editing.editorCommand` | machine | string, max 400, check: empty or contains `{file}` | `""` | live | **blocked** |
| `kinetic.layout.presets` | user | json (`[{ name, layout }]`, max 50) | `[]` | live | ask |
| `kinetic.output.runsKept` | user | number 1–100 step 1 | 10 | restart (read when a run starts; Task 7 review M3) | allowed |
| `kinetic.output.runSizeMb` | user | number 1–50 step 1, unit MB | 2 | restart (read when a run starts; Task 7 review M3) | allowed |
| `kinetic.output.reportIncludeOutput` | user | boolean | true | live | ask |
| `kinetic.output.reportIncludeSystem` | user | boolean | true | live | ask |

- [ ] **Step 1: Write the failing tests**
  - `defineSetting` throws for `id: "uiScale"`, `"Kinetic.a.b"`, a default 3 for uiScale, and a json kind with no schema.
  - `resolveValue(uiScale, 1.25, true)` → `{ value: 1.25, bad: false }`; `(uiScale, "big", true)` → `{ value: 1, bad: true }`; `(uiScale, undefined, false)` → `{ value: 1, bad: false }`.
  - Editor command `"code --goto"` resolves bad with `check` giving `"settings.editing.editorCommand.fileMissing"`; `""` and `"kate --line {line} {file}"` are fine.
  - `agentAccessOf` → `"ask"` when omitted; editor command is `"blocked"`.
  - Every core setting's `section` is a core section; every `title`/`description`/check key exists in `en`; ids are unique.
- [ ] **Step 2: Run** `npx vitest run apps/desktop/test/unit/settings-registry.test.ts` → FAIL.
- [ ] **Step 3: Implement.** Add the new strings keys with slots `label` (setting titles, Title Case: "Interface Size", "Language", "Editor Command", "Runs Kept", "Run Size", "Include Output", "Include System Info"), `description` (sentence case), `errorWhat`/`errorFix` (check messages) and `title` (sections: "Appearance", "Editing", "Output", "Video"). The editor command's hint is exemplar E29 verbatim: `Kinetic fills in '{file}' and '{line}'.`
- [ ] **Step 4: Run** → PASS; full `npm run check`.
- [ ] **Step 5: Commit** `feat(settings): the settings registry core and adr 0009`.

**As built (Task 4):**
- `kinetic.layout.presets` needs a section, so `CORE_SECTIONS` has a fifth, `layout` (App tab, title "Layout"); sections are ordered per tab.
- The run size title stays "Run Size Limit", as Task 1 seeded and approved it (the plan said "Run Size").
- No descriptions for Runs Kept and Run Size Limit (copy.md: no hint when the control is clear); the only description is E29. New keys: `settings.section.layout`, `settings.layout.presets.title`, `settings.appearance.language.en` ("English", the enum option's title) and `settings.editing.editorCommand.fileMissing` (`errorFix`: "Add '{file}' where the file name goes.", after review: no product name, and says what the token marks).
- The check returns its key from a `message:` object value (`FILE_MISSING.message`) so the key-usage check sees it; `UNUSED_OK` is now empty.
- **`SettingDef<T>` is replaced by `AnySettingDef`** (review I1): a union keyed by kind (`BooleanSetting`, `NumberSetting`, `EnumSetting`, `StringSetting`, `JsonSetting<T>`), each with a typed `default` and `check`, and no `check` on json (it refines in its schema). `CORE_SETTINGS: AnySettingDef[]` has no cast. `def.kind.type` alone doesn't narrow `def`, so `isKind(def, "number")` is the type guard. `defineSetting` has one overload per kind; `schemaOf` and `resolveValue` return `ValueOf<D>`. Later tasks **must** use `AnySettingDef` wherever this plan says `SettingDef` (Tasks 5, 9, 14, 17): `registerSetting(def: AnySettingDef)`, `listSettings(): readonly AnySettingDef[]`, `searchSettings(…, defs: readonly AnySettingDef[], …)`. Never call `check` directly; `resolveValue` is the only way a stored value reaches it.
- `number` kinds are checked on their step, counted from `min`, float-safe (review I2). uiScale's `unit: "%"` is a fraction shown ×100: the generated doc (Task 12) and the control (Task 16) multiply by 100.
- `PresetsSchema` is `z.looseObject` with `name.min(1)` (review I3): fields a newer build adds survive a resolve and a write-back. Any later json setting's schema should be loose the same way.
- **New text for owner review** (show it on the final review page, Tasks 19–20, marked as new):
  - `settings.editing.editorCommand.fileMissing`: "Add '{file}' where the file name goes."
  - `settings.section.layout`: "Layout"; `settings.layout.presets.title`: "Layout Presets"; `settings.appearance.language.en`: "English"
  - (Task 5, main-side toasts, still English until notices become keys) "Some settings had unusable values and use their defaults"; "Settings couldn't be updated ({reason}); changes last until you quit", where {reason} is plain words such as "the disk is full", "the disk is read-only" or "permission denied". The existing "Settings were unreadable and were reset" now also covers state.json (window, recent projects). **Superseded by Task 6:** these toasts are keys now, with owner-approved words (see "Notice copy, owner-approved" under Task 6's As built).
  - `settings.layout.presets.saveFailed`: "Couldn't save Layout Presets" (toast slot, a fragment; warning toast in `Dock.tsx` when saving presets fails)

### Task 5: Settings files, the state split and the v1 migration (hard requirement)

**Files:**
- Create: `apps/desktop/src/shared/state-schema.ts` (`WindowStateSchema`, `Rect`, `StateSchema`, `AppState`, `DEFAULT_STATE`; moved from `settings-schema.ts`)
- Modify: `apps/desktop/src/shared/settings-schema.ts` → the **v1 file format, read only by the migration** (`SettingsV1Schema`, a `looseObject`, every field optional)
- Create: `apps/desktop/src/main/keyed-file.ts`, `apps/desktop/src/main/settings-migrate.ts`, `apps/desktop/src/main/state.ts`
- Modify: `apps/desktop/src/main/settings.ts` (`SettingsStores`; `addRecent` and `clampBounds` stay, typed on `AppState`)
- Create: `apps/desktop/test/fixtures/settings/v1-full.json` (a real v0.6.0 file, every field set, including `safeZonesShowOptional: false` as drag-dock writes it and an unknown key `"futureThing": {"a": 1}`)
- Modify: `apps/desktop/test/unit/settings.test.ts`; Create: `apps/desktop/test/unit/settings-migrate.test.ts`
- Modify: `docs/guide/settings.md` (the files and the migration)

**Interfaces:**
- Consumes: `CORE_SETTINGS`, `resolveValue` (Task 4).
- Produces:
  - File formats: `settings.json` and `machine.json` are `{ "version": 2, "values": { [id]: value } }`; `state.json` is `{ "version": 1, window, recent, lastProject?, layout?, dismissedCompactHint, ...unknown kept }`.
  - `class KeyedFile { static load(dir: string, name: "settings.json" | "machine.json", io?: SettingsIo): Promise<{ file: KeyedFile; notice?: string }>; values(): Readonly<Record<string, unknown>>; set(id: string, value: unknown): Promise<void>; remove(id: string): Promise<void>; setMany(patch: Record<string, unknown>, removed?: string[]): Promise<void>; onSaveFailed?: (e: unknown) => void }` (atomic write as today; serialized queue; unknown ids and top-level fields kept; a file whose `version` is above 2 is read per key and written back with its own `version`)
  - `class StateStore` with today's `SettingsStore` behaviour on `StateSchema` (`load`, `get(): AppState`, `update(patch: Partial<AppState>)`).
  - `SettingsStores.load(dir: string, io?: SettingsIo): Promise<{ user: KeyedFile; machine: KeyedFile; state: StateStore; notice?: string; badIds: string[] }>` (`badIds` from `resolveValue` over core settings; one notice for all of them, the ids go to Output)
  - `migrateV1(v1: unknown): { user: Record<string, unknown>; machine: Record<string, unknown>; state: Record<string, unknown> }` (pure) and `runMigrationIfNeeded(dir, io): Promise<"none" | "migrated">`
  - Mapping: `uiScale` → `kinetic.appearance.uiScale`; `userPresets` → `kinetic.layout.presets`; `editorCommand` → machine `kinetic.editing.editorCommand`; `safeZonesShowOptional` → **state** `safeZonesShowOptional` (Task 18 promotes it); `window`, `recent`, `lastProject`, `layout`, `dismissedCompactHint` → state; any other key → user `values` under its own name (kept, unused).
  - Write order: `settings.v1.json` (a byte copy of the original), then `machine.json`, then `state.json`, then `settings.json` last (atomic rename). Until that rename the old file is still v1, so a crash migrates again from scratch.

- [ ] **Step 1: Write the failing tests** (temp folders, as `settings.test.ts` does)
  - **Migration test with the old file:** load from `v1-full.json` → every value equals the fixture's in its new home (table above), `settings.v1.json` is byte-identical to the fixture, `futureThing` is in user `values`, and a second load does nothing (`"none"`).
  - A crash before the final rename (the `rename` hook throws on `settings.json`) → the next load migrates again and gives the same result.
  - A v1 file with a bad `uiScale` (5) keeps the other values; `kinetic.appearance.uiScale` resolves to 1 with `badIds` naming it, and the raw 5 is still in the file after another key is written.
  - A v1 file whose JSON is corrupt keeps today's behaviour (`.bad` copy, defaults, notice).
  - `version: 3` with an extra top-level field → values read per key, nothing reset, no `.bad`; after `set`, the file still says `version: 3` and keeps the extra field.
  - Unknown id `acme.x.y` survives `set` of another id.
  - Today's state tests (`addRecent`, `clampBounds`, atomic write, one save-failure report, concurrent updates) pass on `StateStore`.
  - Replace the old "version 2 file → defaults" test (it pinned the fragility this task fixes).
- [ ] **Step 2: Run** `npx vitest run apps/desktop/test/unit/settings.test.ts apps/desktop/test/unit/settings-migrate.test.ts` → FAIL.
- [ ] **Step 3: Implement.** Main keeps using the stores only through `SettingsStores` (callers move in Task 6).
- [ ] **Step 4: Run** → PASS; full `npm run check`.
- [ ] **Step 5: Commit** `feat(settings): split settings from state and migrate v1 files without loss`.

**As built (Task 5):**
- **A bridge seam until Task 6:** `LegacySettingsView` in `main/settings.ts` serves the old `Settings` shape (`settings:get` / `settings:update`) over the new stores, so the app works between Task 5 and Task 6. `settings-schema.ts` keeps the old `SettingsSchema`/`Settings`/`DEFAULT_SETTINGS` for it, next to `SettingsV1Schema`. Task 6 deletes the view and the old schema with the old channels. The view checks registry values with `schemaOf` (so an off-step uiScale or an editor command without `{file}` now rejects), stores an empty editor command as "absent", and reports a failed save once across the three files.
- **Shared file code** lives in `main/keyed-file.ts`: `readJsonFile` (missing / unreadable / reset with `.bad`), `writeJsonAtomic`, `WriteQueue` (serialized writes, one save-failure report) and `parseKeyed`. `StateStore` uses the same pieces.
- **A migration that can't write** (beyond the plan): `SettingsStores.load` runs the session on the migrated values in memory (`KeyedFile.inMemory`, `StateStore.inMemory`), leaves every file as it was, and gives a notice. The next start tries again.
- **Retry merges:** a `machine.json` or `state.json` left by a crashed migration is merged into, not replaced (its unknown ids and fields kept; migrated values win).
- **`state.json`** is a `looseObject` whose `version` is any integer ≥ 1, kept as read, so a newer build's state isn't reset. `safeZonesShowOptional` defaults to true.
- **Notices:** one string; file notices first (each once), then "Some settings had values Kinetic can't use, so their defaults are in use." when `badIds` is non-empty. `window-app.ts` logs the bad ids to the diagnostics log. They are still English main-side text: the keys come with the bridge work.
- **Integration tests** that waited for `recent`/`lastProject` in settings.json now read state.json (`app-look`, `app-crash`).
- **After review (Task 5):**
  - uiScale's kind step is 0.01 (any whole percent: v0.6's Percent field saved typed sizes like 1.23); the dialog slider keeps its own step of 5. The step tolerance is the float error of the computation (`4·ε·(|v|+|min|)/step`).
  - `state.json` is read field by field (`parseState`): a bad field falls back alone and its raw value stays in the file until that field is written; only a non-object file is set aside.
  - `LoadedStores.notices: string[]` replaces `notice?`: one notice per kind of problem, deduped. `settings:notice` now hands them out one per call (null when none is left) and `ui/shell/start.ts` toasts each; `queueNotice`/`notify` join the same queue.
  - `SettingsIo` is `{ rename, writeFile }`; every loader takes a `Partial<SettingsIo>`. Writes are flushed (fsync, then the folder), a busy rename (EPERM, EBUSY, EACCES) is retried 3 times, a symlinked file is written through to its target, and the mode is kept. `.bad` copies are byte-exact and numbered (`.bad`, `.bad.2`, …) by `writeNewFile`, never overwritten.
  - The v1 test is a real shape only (no `version` plus a `values` object is a half-written v2 file, not v1); v1 keys named like Object members are kept.
  - `Dock.tsx` catches a failed preset save with a toast (`settings.layout.presets.saveFailed`).
- **A downgrade and back keeps everything** (review I3, owner decision 2026-12-02 "Keep everything, merge"): `settings.v1.json` is never overwritten (then `settings.v1.2.json`, …; a byte-identical backup already there is enough, so a crash retry writes none). A re-migration starts user values from the newest `settings.json.bad*` that parses as v2+, and machine/state from the files left; v1 values go on top only where they differ from v0.6's defaults; recent projects merge (v1's order first, cap 10); `lastProject` is v1's if set; unknown ids, extra fields and the newer version of both are kept. Pinned by the probe D round trip in `settings-migrate.test.ts`. Recorded in ADR 0009 and settings.md.
- **Task 6 must also know** (from the Task 5 review):
  - `SettingsV1Schema` lives in `settings-schema.ts` and must survive when Task 6 deletes the old `SettingsSchema`/`Settings`/`DEFAULT_SETTINGS`: keep the file for it, or move it into `settings-migrate.ts`.
  - `ipc.ts` `window:setZoom` still validates with `SettingsSchema.shape.uiScale` (switch to `schemaOf(uiScale)`), and `forgetRecent` uses the `Settings` type; both must move.
  - The new `settings.set` stores exactly what the user set, never a value from `resolveValue` (snapped or a default), or "never rewrite" breaks.
  - Unknown v1 keys sit in user values under bare names (`futureThing`), which don't match the id pattern: Task 6's id checks and Task 11's export must keep them, not refuse or drop them.
  - `safeZonesShowOptional` isn't in `LegacySettingsView`'s `STATE_KEYS`; Task 13 points drag-dock's writes at `state.update`.
  - Notices become strings keys (copy.md's toast slot), one per toast, as now.

- **Re-review fixes (Task 5):** if settings.json is missing and a `settings.json.bad*` parses as v2+ (v0.6 opened and quit without writing), it is put back byte for byte (`runMigrationIfNeeded` returns `"restored"`). After any restore or migration (and on any start where settings.json isn't v1), every `settings.json.bad*` that parses as v2 is retired: renamed byte for byte to `settings.v2.json`, `settings.v2.2.json`, … (never over another; a byte-identical one is just removed), so a used set-aside is never restored again and a later reset stays a reset (review R7, pinned by S1 and S2). The v1 backup is written through a temp file and a rename. The merge is factored into `planMigration(dir, v1Json)`, which the in-memory fallback uses too. Known limits documented in settings.md (a deliberate reset to a v0.6 default and a project removed from recent in v0.6 both come back).

**State of the branch for Task 6** (after Tasks 1–5, head of `settings-strings`):
- **Registry (Task 4):** `apps/desktop/src/shared/settings/{types,define,core}.ts`. Use `AnySettingDef`, narrow with `isKind`, read values only through `resolveValue(def, raw, present)` (it snaps numbers onto their step; never write its result back), validate a new value with `schemaOf(def)` (a check's error message is its strings key, e.g. `settings.editing.editorCommand.fileMissing`). uiScale steps by 0.01; the dialog slider's 5 is UI only.
- **Files (Task 5):** `SettingsStores.load(dir, io?)` in `apps/desktop/src/main/settings.ts` gives `{ user, machine, state, notices: string[], badIds }`. `user`/`machine` are `KeyedFile`s (`values()`, `set`, `remove`, `setMany`, once-only `onSaveFailed`); `state` is a `StateStore` (`get`, `update`, `onSaveFailed`; `update({ lastProject: undefined })` clears). Writes are atomic, flushed, serialized, keep links and modes; nothing a file holds is dropped (unknown ids, fields, newer versions, raw bad values).
- **The seam to remove:** `LegacySettingsView` (same file) serves the old `settings:get`/`settings:update` shape; `settings-schema.ts` keeps the old `SettingsSchema`/`Settings`/`DEFAULT_SETTINGS` only for it. Delete both with the old channels, but keep `SettingsV1Schema` (the migration imports it) and the `put`-safe handling of bare unknown keys (`futureThing`).
- **Callers still on the old shape:** `ipc.ts` (`settings:get`/`update`, `window:setZoom` on `SettingsSchema.shape.uiScale`, `forgetRecent` typed `Settings`, recent/lastProject updates), `window-app.ts` (zoom from `settings.get().uiScale`, window bounds, lastProject), `Dock.tsx` (layout, presets with its new catch, compact hint), `project.ts` (recent), `builtin-sources.ts`, `SettingsDialog.tsx`.
- **Notices:** `settings:notice` hands out one queued notice per call (null when empty); `start.ts` toasts each; `queueNotice`/`notify` join the queue. The texts are still English main-side strings; making them keys is open.
- **Tests to keep green:** `test/unit/{settings,settings-migrate,settings-registry}.test.ts`, integration `app-settings`, `app-layout`, `app-crash`, `app-look` (the last two now read state.json).
- **Open owner items:** the "New text for owner review" list above (Tasks 4–5).

### Task 6: The bridge, and every caller moved to settings or state

**Files:**
- Modify: `apps/desktop/src/shared/bridge.ts`, `apps/desktop/src/ui/preload.ts`, `apps/desktop/src/main/ipc.ts`, `apps/desktop/src/main/window-app.ts`
- Modify callers: `apps/desktop/src/ui/shell/Dock.tsx` (layout, presets, compact hint), `apps/desktop/src/ui/project.ts` (recent), `apps/desktop/src/ui/checks/builtin-sources.ts`, `apps/desktop/src/ui/shell/SettingsDialog.tsx` (reads and writes through the new calls; no visual change; its text is swept later)
- Test: `apps/desktop/test/unit/settings-ipc.test.ts` (new), `apps/desktop/test/integration/app-settings.test.ts` (keep passing), `apps/desktop/test/integration/app-layout.test.ts` (keep passing)
- Modify: `docs/guide/settings.md`, `docs/guide/app-shell.md` (where the layout is remembered)

**Interfaces:**
- Consumes: `SettingsStores`, `KeyedFile`, `StateStore` (Task 5); `CORE_SETTINGS`, `schemaOf` (Task 4).
- Produces (bridge, `window.kinetic`):
  - `settings.all(): Promise<{ user: Record<string, unknown>; machine: Record<string, unknown> }>`
  - `settings.set(scope: "user" | "machine", id: string, value: unknown): Promise<void>` (rejects with a reason)
  - `settings.reset(scope: "user" | "machine", id: string): Promise<void>`
  - `settings.onChanged(cb: (scope: "user" | "machine", id: string) => void): () => void`
  - `settings.notice()` and `settings.onNotice` unchanged
  - `state.get(): Promise<AppState>`; `state.update(patch: Partial<AppState>): Promise<void>`
- Main-side validation for `settings:set`: a core id must match its scope and pass `schemaOf`; an id starting `kinetic.` that is not core is refused; any other id must be owner-prefixed, JSON-serializable and at most 64 KiB. Only the UI page may call it (`requireUi`).

- [ ] **Step 1: Write the failing tests**
  - Unit (handlers called with a fake event, like the existing ipc tests): setting uiScale 1.5 in user scope persists; uiScale in machine scope rejects; `kinetic.nope.x` rejects; `acme.a.b` with 70 KiB rejects; editor command `"code"` rejects with the `fileMissing` key; `onChanged` fires once per accepted set.
  - Integration: the existing Settings tests (150 % persists, Kate preset, `{file}` error, Escape) and the layout-restore tests pass unchanged; a relaunch keeps window bounds, recent projects and the layout (now from `state.json`).
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement**, removing `settings:get` / `settings:update`. Zoom at start reads `kinetic.appearance.uiScale`.
- [ ] **Step 4: Run** → PASS; full `npm run check`.
- [ ] **Step 5: Commit** `refactor(settings): settings and state through separate bridge calls`.

**As built (Task 6):**
- **Main:** `SettingsService` in `main/settings.ts` replaces `LegacySettingsView`: `all()` (copies of both files' values, as stored), `value(def)` (resolved, for main's own reads: zoom at start, the editor command), `set`/`reset` (checked by `checkSettingWrite`, then stored exactly as given), `onChanged`, `state` (the `StateStore`), and one `onSaveFailed` across the three files. `settings-schema.ts` now holds only `SettingsV1Schema`.
- **Channels:** `settings:all`, `settings:set`, `settings:reset`, `settings:notice`, `state:get`, `state:update`; main sends `settings:changed` (scope, id) to the UI window after each accepted write (none for a refused or failed one). `set`, `reset` and `state:update` are `requireUi`; reads are not, as before. `state:update` takes only known `StateSchema` fields (not `version`), each checked by `StateStore.update`. `window:setZoom` checks with `schemaOf(uiScale)`.
- **Id checks:** a core id must be in its own scope and pass `schemaOf` (a check's message is its strings key); a non-core `kinetic.` id is refused; any other id must match the setting id pattern (`isSettingId`, now exported from `define.ts`) and hold plain JSON (`JSON.stringify` round-trips deep-equal: NaN, undefined, Dates are refused) of at most 64 KiB. A bare v1 key (`futureThing`) can't be set or reset, but stays in the file and in `all()`.
- **Helper:** `coreSetting(id, kind)` in `core.ts` finds a core setting narrowed to its kind (used by ipc, window-app, Dock, SettingsDialog).
- **Notices are keys** (`shared/notices.ts`): `Notice` is a union of strings keys; `noticeText(n)` (literal `t` calls, so the key-usage check sees them) is the only place one becomes words; `start.ts` toasts `noticeText(n)`. `queueNotice`/`notify` take a `Notice`; the queue dedupes by key. The error cause (`reasonOf`, plain English) travels in `reason` for the diagnostics log only: a reason inside the toast broke the copy lint (lower-case fragments, toasts over 64 characters), so the toasts no longer carry one. **Deviation** from the Task 5 copy the owner list held: "Settings couldn't be updated ({reason}); changes last until you quit" is now without the reason (below).
- **UI callers:** `Dock.tsx` reads presets with `resolveValue` from `settings.all()`, writes them with `settings.set("user", …)`, and keeps the layout and the compact hint in state; `project.ts` reads recent from state; `SettingsDialog.tsx` reads both values with `resolveValue` and writes with `set` (an empty editor command is a `reset`), no visual change. `builtin-sources.ts` needed no change (it never read settings).
- **Tests:** new `test/unit/settings-ipc.test.ts` (electron mocked; handlers called with a fake UI event). `settings.test.ts` has `SettingsService` tests in place of the legacy view's. Integration tests moved to the new calls (app-settings, app-shell, app-look, app-layout, app-checks, app-drag, app-project, app-crash).
- **Tooling trap, fixed (review I1):** incremental `tsc -b` missed every error caused by a change to a `declare global` file (`bridge.ts`), so `npm run typecheck` passed while `Dock.tsx` still called the removed `settings.get`. `typecheck` now runs `tsc -b --force` (about a second more); app-shell.md, Tests, says why.
- **After review (Task 6):** every `set` checks plain JSON and a size cap before the schema, core values included (`checkPlainJson`: 1 MiB core, 64 KiB other; ids at most 200 characters; a `state:update` patch plain JSON of at most 1 MiB), so undefined, NaN, Date or BigInt inside a preset is refused and never uses up the save-failed notice (M1). This caught Dockview: its `toJSON()` holds `undefined` fields, so `layout.serialize()` and a saved preset now go through `plainLayout` (JSON round trip) in `ui/layout/api.ts`. Regression tests pin `__proto__`/`constructor` ids, values and state keys, a subframe sender, a bare-key reset and a failed save over IPC (M6). The doc quotes of the restarted notice name the key now (M2). Left for later: M3 (one failed write can show two toasts; Task 7 or 19), M4 (a no-op reset still writes and announces), M5 (map common causes to keys, or a "Show Diagnostics Folder" action).
- **Notice copy, owner-approved (2026-12-02, Task 6 review R1):** plain cause and effect, never soft phrasing such as "until you quit" or "for now".
  - `settings.notice.reset`: "Settings were damaged and reset to defaults; a copy was kept" (was "Settings were unreadable and were reset") **approved**
  - `settings.notice.unreadable`: "Settings couldn't be read; using defaults until restart" **approved**
  - `settings.notice.notUpdated`: "Settings couldn't be updated; changes revert on restart" (replaces Task 5's "…({reason}); changes last until you quit") **approved**
  - `settings.notice.saveFailed`: "Couldn't save settings; recent changes revert on restart" **approved**
  - Still for the final review page, marked new: `app.notice.restarted` "The window stopped responding and was restarted"; `settings.notice.badValues` "Some settings had unusable values and use their defaults" (Task 5's words, now a key).

### Task 7: The UI settings runtime, and the first new settings

**Files:**
- Create: `apps/desktop/src/ui/settings/registry.ts`, `apps/desktop/src/ui/settings/use-setting.ts`
- Modify: `apps/desktop/src/main/output-log.ts` (runs kept and run size from the settings, read when a run starts), `apps/desktop/src/ui/shell/ReportViewer.tsx` (the two checkboxes start from and write to `kinetic.output.reportInclude*`)
- Modify: the strings guard's `ENFORCED` list (add `settings/`)
- Test: `apps/desktop/test/unit/settings-runtime.test.ts`, `apps/desktop/test/unit/output-log.test.ts` (extend), `apps/desktop/test/integration/app-crash.test.ts` (extend: the choice is remembered)
- Modify: `docs/guide/settings.md`, `docs/guide/diagnostics.md` (retention is a setting now)

**Interfaces:**
- Consumes: bridge calls (Task 6), `CORE_SETTINGS`, `CORE_SECTIONS`, `resolveValue`, `schemaOf` (Task 4).
- Produces:
  - `registerSetting(def: SettingDef): Unregister` (throws on a duplicate id; unregistering hides it and **keeps its stored value**)
  - `registerSettingsSection(def: SectionDef): Unregister`
  - `listSettings(): readonly SettingDef[]`; `listSections(tab?: Tab): readonly SectionDef[]`
  - `getValue(id: string): unknown`; `isChanged(id: string): boolean`; `isBad(id: string): boolean`
  - `setValue(id: string, value: unknown): Promise<void>` (validates with `schemaOf`, then routes by scope: user/machine → bridge; project and project-local → Task 10's routes, which throw "no project open" until then)
  - `resetValue(id: string): Promise<void>`
  - `subscribeSettings(fn: () => void): Unregister`; `useSetting<T>(id: string): T`
  - `loadSettings(): Promise<void>` (called once at start, before the first render that reads a setting)

- [ ] **Step 1: Write the failing tests**
  - Runtime (bridge faked): core settings are listed at start; `setValue("kinetic.appearance.uiScale", 3)` rejects without calling the bridge; `setValue(…, 1.5)` calls `settings.set("user", …)`; `isChanged` flips; `resetValue` calls `settings.reset`; a stored bad value gives the default and `isBad` true; registering `acme.a.b`, unregistering, registering again gives back the stored value.
  - Output log: with `runsKept` 3, a fourth run prunes the oldest; with `runSizeMb` 1, a run stops at 1 MB (same behaviour as today's caps, read from the setting).
  - Integration: untick "include system info" in the report viewer, close, reopen the app → still unticked.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.** Main reads the two output settings from `SettingsStores` (it does not need the UI runtime).
- [ ] **Step 4: Run** → PASS; full `npm run check`.
- [ ] **Step 5: Commit** `feat(settings): settings runtime, output retention and report choices`.

**As built (Task 7):**
- **Runtime** (`ui/settings/registry.ts`, `ui/settings/use-setting.ts`): `AnySettingDef` throughout (not `SettingDef`). `registerSetting` runs `defineSetting` on the declaration; each registration has its own token, so an old unregister never removes a newer one. `getValue` is undefined for an id not registered (an extension turned off), and keeps the same object until that setting's declaration or raw value changes (`useSyncExternalStore`). `isChanged` = the value in use differs from the default (deep, by JSON); a bad stored value is `isBad`, not changed. `setValue` checks plain JSON (`isPlainJson`, the UI twin of main's `checkPlainJson`) and `schemaOf` before the bridge; the new value is in use at once (a checkbox flips in the same click), kept over a re-read that lands while the write is in flight, and put back if main refuses or can't save it. Project scopes read their defaults and reject "no project open" until Task 10 (the `fileScope`/`noProject` branches are where its routes go). `loadSettings` runs in `main.tsx` before the first render, never rejects, and re-reads `settings.all()` after each `settings:changed` (the latest read wins).
- **M3 (one failed write, two toasts) is still open, for Task 16:** the runtime shows nothing itself, and the report viewer adds no toast (main's `settings.notice.saveFailed` is its only one). But exemplar E23 ("Couldn't save Interface Size." / "It resets when Kinetic restarts.") is a caller toast for a failed save, and main's notice fires on the same failure. Task 16 must pick one: for example, main's notice only for state writes and saves the page didn't ask for, with each caller reporting its own failed `setValue` (then the report viewer needs its own toast). `Dock.tsx` (preset save toast) and `SettingsDialog.tsx` still call the bridge directly; Task 16 rewrites the dialog onto the runtime, and Dock's presets should follow.
- **Report viewer:** both checkboxes are the two settings. If a save fails, the choice still holds for that viewer (local `unsaved` overlay), so excluding system info works on a full disk.
- **Output retention:** `outputLimits(settings)` in `main/output-log.ts`; `startOutputRun(dir, now, pid, limits)` takes `{ keepRuns, maxBytes }` (MB = 1024 × 1024, as the old 2 MB cap), read once at launch.
- **Deviations:** the plan's "add `settings/` to `ENFORCED`" has nothing to do: Task 3 replaced `ENFORCED` with `NOT_YET_SWEPT`, which holds every new file to zero already. The output-log tests went into `test/unit/output-log-file.test.ts` (`output-log.test.ts` tests the UI's Output list, not the run file). The app-crash test extends the viewer test: untick, wait for settings.json to hold it, throw a second window error and kill the app (a clean quit ends the crash dialog, and a kill alone leaves no report to view), relaunch, View report → still unticked.
- **Test driver (beyond the plan):** rendering after `loadSettings` moved the shell's mount after `did-finish-load`, so app-settings' first Ctrl+, was lost (3 of 4 failed). `app-driver.ts` now says ready, and ends `reload()`, only after the shell's mount signal (`project:listening`, as the smoke check); the harness's own 30 s start bound and `pageBound` cover a page that never mounts; app-shell.md, Tests, says why. Task 8 (the locale before the first render) relies on it.
- **After review (Task 7):** M1 the current run is never pruned (a later-dated file can't outrank it; keep `runsKept − 1` others). M2 a re-read keeps a value's object when it is equal, so `getValue` keeps its identity until that setting changes (test uses `toBe`). M3 `runsKept` and `runSizeMb` are `applies: "restart"` (coordinator's call; table above updated). M4 `loadSettings` never rejects: the `onChanged` subscription is caught too, and after 3 s (`LOAD_WAIT_MS`) without an answer the page renders with the defaults and applies the values when they come; each failure goes to the diagnostics log. N1 one `isPlainJson` (`shared/plain-json.ts`) for page and main, refusing -0 and cycles; main's `checkPlainJson` uses it plus the size cap. N2 the driver reports "the page loaded but the shell never mounted (no project:listening)" 25 s after load, and the harness fails the launch with it.
- **New owner-facing text:** none.

### Task 8: Locale files and the language setting

**Risk:** Medium. Shared strings and settings infrastructure, with a visible language choice.

"Adding a language = adding a file, no code changes" (owner, #21).

**Files:**
- Create: `apps/desktop/src/shared/strings/locales/` (holds `<code>.json` files: flat `{ key: text }`; empty in this build: English is `en.ts`)
- Modify: `apps/desktop/build.mjs` (copy `src/shared/strings/locales/*.json` to `dist/locales/`), and check `apps/desktop/electron-builder.config.cjs` ships `dist/locales/` (it ships `dist/`; add a packaging test assertion if it does not already cover subfolders)
- Create: `apps/desktop/src/main/locales.ts`; Modify: `apps/desktop/src/main/ipc.ts`, bridge, preload
- Modify: `apps/desktop/src/ui/settings/registry.ts` (fills the language options), `apps/desktop/src/ui/main.tsx` (loads the chosen locale before the first render)
- Create: `apps/desktop/test/fixtures/locales/xx.json` (a pseudo-locale for tests: a few keys, one with a plural)
- Test: `apps/desktop/test/unit/locales.test.ts`, `apps/desktop/test/unit/strings-lint.test.ts` (extend: every file in the locales folder passes `lintLocale`)
- Modify: `docs/guide/strings.md` (how to add a language)

**Interfaces:**
- Produces:
  - `listLocales(dir: string): Promise<string[]>` (always includes `"en"`; codes match `/^[a-z]{2,3}(-[A-Z]{2})?$/`; other file names ignored)
  - `loadLocale(dir: string, code: string): Promise<Record<string, string> | null>` (null for a bad code, a missing file, over 1 MiB, invalid JSON or a non-string value; never throws)
  - Bridge: `strings.locales(): Promise<string[]>`; `strings.load(code: string): Promise<Record<string, string> | null>`
  - Language options are `{ value: code, title: <the language's own name from Intl.DisplayNames(code)> }`.

**Notes from the Task 1 review:**
- `lintLocale` must require each locale text to use exactly the English entry's placeholder names (`checkMessage` from `format.ts` lists them, quoting-aware). Otherwise a wrong name falls back to English silently in tests but renders the raw `{name}` in the shipped app, so tests cannot show what users see.
- From the Task 2 review, `lintLocale` should also: reject an empty translation (the UI would show nothing); check each plural's branches against `new Intl.PluralRules(code).resolvedOptions().pluralCategories` (Polish with only `one`/`other` is wrong for 2–4 and 5+; a warning is enough); and compare placeholder kinds as well as names (English `{n}` against a locale's `{n, number}`). Optional: a relative length cap (for example 1.6× the English shown length) to protect fixed-size layouts.
- The locale guide (`docs/guide/strings.md`, how to add a language) notes that there is no `select`: a translation that needs gender or other variants can't use it, and a text that tries falls back to English.

- [ ] **Step 1: Write the failing tests**
  - `listLocales` on a temp folder with `xx.json`, `de-DE.json`, `../x.json`-style names and `notes.txt` → `["de-DE", "en", "xx"]`.
  - `loadLocale` rejects `"../etc"`, a 2 MiB file, `{ "a": 1 }`; loads `xx.json`.
  - With the stored language `xx` and the fixture folder, `t` returns the `xx` text after start; with a stored `zz` (no file) the app uses English and gives one notice; the setting keeps `zz` (not deleted).
  - `lintLocale` passes for `xx.json`.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.** Tests point main at the fixture folder through the existing test-hooks mechanism (`apps/desktop/src/shared/test-hooks-arg.ts`), not a new env var.
- [ ] **Step 4: Run** → PASS; full `npm run check`.
- [ ] **Step 5: Commit** `feat(strings): locale files and the language setting`.


**Review note (from Task 4):** language names are autonyms ("English", "Deutsch") and are not translatable. `settings.appearance.language.en` is a key today, so a German file could carry "Englisch". When the options are filled at run time, take each option's title from its own locale file (each locale names itself), or keep the keys and mark their notes "do not translate" and have the lint or the locale loader refuse a translation. Decide here and pin it with a test.
**As built (Task 8):**
- **Main:** `main/locales.ts`: `listLocales(dir)`, `loadLocale(dir, code)` as planned (null also for `"en"`: English is built in, an `en.json` is never read; a `__proto__` key stays data), `MAX_LOCALE_BYTES`, and `localesDirFor(bundleDir, o)`: `locales` next to `main.cjs`, or `WindowAppOptions.localesDir` **only with the test hooks**. The app reads no new environment variable; only the test driver turns the harness's `launchApp({ localesDir })` into that option (`KINETIC_TEST_LOCALES_DIR`, driver-only). Bridge `strings.locales()` / `strings.load(code)` (channels `strings:locales`, `strings:load`; reads, so not `requireUi`, like `settings:all`).
- **Build:** `apps/desktop/build-locales.mjs` `copyLocales(from, to)` empties `dist/locales/` and copies the `.json` files (a removed language must not linger in `dist/`); `stage.mjs` already ships `dist/` subfolders (assertion added in `package-output.test.ts`). The source folder holds only `.gitkeep`.
- **Language names (the Task 4 review note, decided):** autonyms from `Intl.DisplayNames([code]).of(code)` (`shared/strings/languages.ts`: `languageName`, `languageOptions`, `isLocaleCode`), never strings keys. `EnumOption` is now `{ value, title }` (a key) **or** `{ value, name }` (shown as is); `defineSetting` refuses an option with neither or both, and a value twice. `settings.appearance.language.en` is deleted. Pinned in `settings-registry.test.ts` and `locales.test.ts`. Task 12's doc generator and Task 16's dialog must show `name` as is.
- **Options at run time without mutating `CORE_SETTINGS`:** `coreSettings(codes)` / `withLanguages(codes)` in `shared/settings/core.ts` return new declarations (`LANGUAGE_ID` exported). Main lists the files at start and passes `coreSettings(...)` to `SettingsStores.load(dir, io, log, core)`; `LoadedStores.core` feeds `SettingsService`, so `checkSettingWrite` accepts a language that has a file. The page calls `setLanguageOptions(codes)` (registry: swaps in the new declaration).
- **Missing language, one notice:** a stored, well-formed code with no file is **not** a bad value to main (no "unusable values" toast; a non-code value still is). The page (`ui/settings/language.ts`, `loadLanguage`, run in `main.tsx` right after `loadSettings`) uses English, keeps the setting, and queues `{ key: "settings.notice.languageUnavailable", language: <its own name> }` (a new member of `Notice`); `start.ts` toasts it first, once. A file that exists but can't be used gives the same notice. `storedValue(id)` (registry) reads the raw stored value for this.
- **Late main:** `loadLanguage` waits at most 3 s (`LANGUAGE_WAIT_MS`) per call, never rejects, and on a late or failed answer renders in English **for that session** (logged). It does not switch later: the setting is `applies: "restart"`, and nothing re-renders the `t` calls (Task 7 review's locale-flash note: no flash at all, English stays).
- **`lintLocale`** now also: `empty` (empty or non-text translation); placeholder kinds by what they take (a plain `{x}` stays plain, since English may pass it a word; `number` and `plural` are interchangeable, both numeric); `plural-forms` (new rule): a plural with any form besides `other` needs every form `Intl.PluralRules(code)` selects for counts 0–1000 (Polish one/few/many; French "many" is only for millions, so not required). **Deviation:** a hard finding, not a warning; a plural with only `other` is exempt (same words for every count, on purpose). `checkMessage` now also returns `kinds` and `plurals`. The optional length cap is not done.
- **Deviation, fixture:** `xx.json` has no plural: English has no plural key yet, and a plural on a key English gives a plain value is refused by the kinds rule. Plurals are covered by the lint unit tests (inline tables).
- **Tests:** `test/unit/locales.test.ts` (new), `settings-ipc.test.ts` (language block), `strings-lint.test.ts` (new rules, every file in the locales folder, the fixture), `strings-format.test.ts`, `settings-registry.test.ts`, `shell-start.test.ts`, `scripts/test/build-locales.test.ts` (new), integration `app-settings.test.ts` ("the language": the first toast in `xx`; `zz` gives English, one notice, the setting kept).
- **New owner-facing text:** `settings.notice.languageUnavailable` (toast): "Language “{language}” isn't available; using English" ({language} is the language's own name, e.g. "Deutsch"). "English" joined the lint's `PROPER_NOUNS`.
- **What Task 9 must know:** nothing in `packages/project` changed. `isPlainJson` (`apps/desktop/src/shared/plain-json.ts`) is desktop-side; `packages/project` can't import it, so `setProjectPref`'s JSON check needs its own (or a move down into `project`).

- **After review (Task 8):** m1 `loadLanguage` drops the keys `lintLocale` refuses (`unknown-key`, `empty`, `placeholders`) before `setLocale`, and logs them: a damaged or hand-edited file shows English for those keys, never a raw `{name}` (test: a tampered `de.json`). m3 one shared 3 s limit (`LANGUAGE_WAIT_MS`) covers both language calls, so a stalled main delays the first render by about 3 + 3 s, not 3 + 3 + 3 (fake-timer test). m2 (packaged read path) is on Task 21's list; n1 and n2 are notes on Task 16. Carry forward: when the first plural key lands in `en.ts` (E22 or E27), add a plural to `test/fixtures/locales/xx.json`.

### Task 9: Project prefs, the minimal JSON edit and `setProjectPref`

**Risk:** High. Writes project files.

**Files:**
- Modify: `packages/project/src/schema.ts` (`prefs: z.record(z.string(), z.unknown()).optional()` on `projectSchema`; `Project.prefs?: Record<string, unknown>`), `packages/project/src/serialize.ts` (`prefs` after `tracks`, keys sorted)
- Create: `packages/project/src/json-edit.ts`
- Create: `packages/project/src/operations/types.ts`, `packages/project/src/operations/registry.ts`, `packages/project/src/operations/set-project-pref.ts`, `packages/project/src/operations/index.ts`
- Modify: `packages/project/src/index.ts` (exports)
- Test: `packages/project/test/json-edit.test.ts`, `packages/project/test/operations.test.ts` (match the package's existing test folder)
- Modify: `docs/guide/project-format.md` (`prefs`), `CLAUDE.md` (the one-line note under "Format change" pointing at ADR 0009; the "Edit operation" recipe names the registry's file)

**No `schemaVersion` bump** (owner decision 1, 2026-12-02): `prefs` is optional and additive, and every v1 reader already keeps unknown members (`looseObject`), so older readers keep `prefs` untouched. ADR 0009 records the exception and the reason, and this task adds one line to CLAUDE.md's "Format change" recipe: "An optional, additive member that older readers keep untouched needs no bump; see `docs/decisions/0009-settings-registry.md`."

**Interfaces:**
- Produces:
  - `type ProjectDoc = Record<string, unknown>` (the parsed `project.json`)
  - `interface OperationCall { type: string; payload: unknown }`
  - `interface Operation<P> { type: string; schema: z.ZodType<P>; validate(doc: ProjectDoc, payload: P): string | null; apply(doc: ProjectDoc, payload: P): ProjectDoc; invert(before: ProjectDoc, payload: P): OperationCall }`
  - `registerOperation<P>(op: Operation<P>): void`; `getOperation(type: string): Operation<unknown> | undefined`
  - `applyOperation(doc: ProjectDoc, call: OperationCall): { doc: ProjectDoc; inverse: OperationCall } | { problem: string }`
  - `setTopLevelMember(text: string, key: string, value: unknown | undefined): { text: string } | { problem: string }`: changes only that member (or adds it as the last member, or removes it when `value` is undefined), printed with the file's own indent and line ending; every other byte unchanged; refuses a duplicate top-level key or text that is not a JSON object.
  - `applyOperationToText(text: string, call: OperationCall): { text: string; inverse: OperationCall } | { problem: string }`: parses, applies, then rewrites only the top-level members whose value changed, through `setTopLevelMember`.
  - `setProjectPref`: `type: "setProjectPref"`, payload `{ id: string; value?: unknown }` (value omitted = remove); id matches the setting-id rule; value JSON-serializable, at most 64 KiB; inverse sets the old value, or removes it if there was none; removing the last pref removes `prefs`.
- [ ] **Step 1: Write the failing tests**
  - `setTopLevelMember`: on a 2-space LF file, a 4-space file, a tab-indented file and a CRLF file, adding then changing then removing `prefs` leaves every byte outside it identical to the original (compare the text with the member cut out); a file with two `prefs` keys is refused; `[]` is refused.
  - `setProjectPref` apply → undo returns a doc deep-equal to the original, for: no `prefs`; `prefs` with another key; the same key with an old value. A bad id and a 70 KiB value are rejected by `validate` with a reason.
  - `applyOperationToText` on a sample project leaves `settings`, `assets` and `tracks` text unchanged.
  - Project parse: a file with `prefs` validates; one without still validates.
- [ ] **Step 2: Run** `npx vitest run packages/project` → FAIL.
- [ ] **Step 3: Implement.** The member scanner walks top-level JSON tokens (strings with escapes, nesting depth) to find the member's byte span; no regex over JSON.
- [ ] **Step 4: Run** → PASS; full `npm run check`.
- [ ] **Step 5: Commit** `feat(project): prefs block and the setprojectpref operation`.

**As built (Task 9):**
- **`isPlainJson` moved down** to `packages/project/src/plain-json.ts` (exported from `@kinetic/project`); main's `settings.ts` and the page's `ui/settings/registry.ts` import it from there; its test moved to `packages/project/test/plain-json.test.ts`. One rule for page, main and project.
- **Setting-id rule:** `packages/project` has its own `isSettingId` (shared/ may import only zod, so `define.ts` keeps its copy); a test in `settings-registry.test.ts` pins both to the same answers.
- **The minimal edit goes below the top level** (beyond the plan): `applyOperationToText` diffs the old and new documents and edits only the members that changed, down through objects, so setting one pref rewrites only that pref's member, not the whole `prefs` block. Other prefs keep their bytes (`1.0`, a 20-digit number, the user's spacing). `setTopLevelMember` is the one-level case of the internal `setMemberAt(text, path, value)`. A new member copies the layout of the member written last in its object (indent, line ending, colon spacing, one-line separator); an empty object in an indented file opens onto lines. The result is checked: it must parse to exactly the operation's document, or nothing is returned but the reason.
- **Refusals:** not valid JSON (comments included), not an object, a key twice in any object on the edit's path (always including the top level), a value that is not plain JSON. `setProjectPref` also refuses a value over 64 KiB **as UTF-8** JSON, one nested over 100 levels (`MAX_PREF_DEPTH`, beyond the plan: the printer and differ recurse), and `prefs` that is not an object. Nothing throws: every failure is `{ problem }` in plain English, for logs; Task 10 maps them to its own keys.
- **Schema:** `prefs` is a `z.custom` object check, not `z.record` (deviation): zod rebuilds a record and drops an own `__proto__` key, and prefs keep every key. `serializeProject` writes `prefs` after `tracks`, keys sorted, and its `ordered` helper now keeps an own `__proto__` key (defineProperty, not assignment).
- **Registry:** `registerOperation` throws on a taken type; `setProjectPref` is in the map from the start (no import side effect). `applyOperation` never changes the document it is given and catches anything an operation throws.
- **Known limits (documented in project-format.md):** a pref the edit rewrites is printed as JSON prints it (undo of a change to `1.0` writes `1`; an undone removal comes back as the last member); a hand-written `"prefs": {}` disappears after set-then-undo (the inverse can't tell "absent" from "empty").
- **Tests:** `packages/project/test/json-edit.test.ts`, `operations.test.ts` (with a seeded 400-layout fuzz: random whitespace, key order, CRLF/LF, BOM, final newline; checked once at 20 000), `validate.test.ts`, `serialize.test.ts` (prefs), `apps/desktop/test/unit/settings-registry.test.ts` (id-rule parity).
- **New owner-facing text:** none (the problem strings are log text).
- **What Task 10 must know:**
  - Task 9 is pure text in, text out. The write is Task 10's: read `project.json` fresh, run `applyOperationToText`, and before the rename **read the file again and compare with the text the edit started from**; if it changed (the user's editor saved meanwhile), run the operation again on the new text (or refuse), so an outside edit is never overwritten. Then temp + fsync + rename, retry EPERM/EBUSY/EACCES, write through a symlink, keep the mode: reuse `writeJsonAtomic` ideas from `main/keyed-file.ts` (it serializes JSON; the project write needs the raw text).
  - Refuse before the edit when `parseProjectText` + `validateProject` give error-severity problems (a damaged file is never written); `applyOperationToText` refuses only what it can't edit safely, not schema errors.
  - The inverse is an `OperationCall`; undo after an outside edit sets the old value and keeps the outside edit (pinned in `operations.test.ts`).
  - `validateProject(...).project.prefs` is the parsed prefs (unknown ids kept) for the UI payload.

- **After review (Task 9):** I1 `applyOperation` runs the inverse's schema and `validate` on the new document and refuses a change whose undo would be refused ("The old value can't be written back, so the change couldn't be undone: …"; pinned for old values `-0`, `1e400`, `-1e400`, 101 levels, 65 KiB). M1 the self-check and the diff's comparison are iterative (`operations/self-check.ts`); a pref write works with 10 000 levels elsewhere in the file. M2 more than 8 changed keys under one object (`MAX_EDITS_PER_OBJECT`) replace that object whole (1000 keys on a 2 MB file: well under 1 s). M3 (coordinator's call per the spec, "validated loosely") a non-object `prefs` is an `invalid-prefs` **warning**: the project opens, `project.prefs` is left out (defaults), `setProjectPref` refuses until it's fixed, the block is never rewritten; `prefs` left the zod schema for a rules-pass check. N1 `isPlainJson` memoises plain objects (linear on shared references); `setProjectPref` first runs one bounded walk (cycle, depth, a 64 Ki node budget). N2 a value that refers to itself has its own reason. N3 the self-check compares key order too (`sameDocument`); an object whose keys would move under key edits is replaced whole. (Re-review 1 R1: that alone still refused good edits when the file held an equal object in another key order; fixed below.) N4 noted: no `Claude-Session:` trailers.
- **New owner-facing text (after review):** the `invalid-prefs` warning, `"prefs" isn't an object, so project settings use their defaults and can't be saved. Change it to an object, such as {}.` (a project problem; problems are English today like the others).

- **Re-review 1 (Task 9):** R1 the diff's "unchanged" test now counts key order too (`sameDocument`), so an object the file holds in another order is rewritten in the new order instead of failing the self-check; pinned with both cases from the review (the edit is written, other prefs keep their bytes, undo is byte-exact). R2 (coordinator's call under hard rule 3) a change whose undo would be refused stays refused, a reset (removal) of a hand-written value Kinetic can't write back included. Such a refusal has `kind: "undo-impossible"` (`OperationProblem`), and its reason names the pref and ends "Fix it in project.json."; **Task 10 shows that reason** (as a key with the pref id; no "this can't be undone" confirmation). R3 for M3: `validateProject` leaves a bad `prefs` out of the project, so `serializeProject(project)` would drop it. Never write project.json through `serializeProject` without putting the raw `prefs` back (today nothing writes through it; Task 10 writes through `applyOperationToText`).

### Task 10: Project and project-local scopes in the app, and Undo/Redo

**Risk:** High. Project scopes, undo and redo.

**Files:**
- Create: `apps/desktop/src/main/project-write.ts`, `apps/desktop/src/main/project-local.ts`
- Modify: `apps/desktop/src/main/ipc.ts`, bridge, preload (`project.applyOperation`, `project.localPrefs`, `project.setLocalPref`)
- Create: `apps/desktop/src/ui/history.ts`
- Modify: `apps/desktop/src/ui/commands/registry.ts` (`RESERVED_SHORTCUTS` becomes `["S", "Delete"]`; `CommandCategory` and `CATEGORY_ORDER` gain `"Edit"` after `"File"`), `apps/desktop/src/ui/commands/defaults.ts` (`app.undo` Ctrl+Z, `app.redo` Ctrl+Shift+Z, both `when` there is something to undo or redo), `apps/desktop/src/ui/settings/registry.ts` (project routes), `apps/desktop/src/ui/project.ts` (history cleared on open and close; prefs read from the payload)
- Test: `apps/desktop/test/unit/project-write.test.ts`, `apps/desktop/test/unit/history.test.ts`, `apps/desktop/test/integration/app-project-prefs.test.ts`
- Modify: `docs/guide/settings.md`, `docs/guide/app-shell.md` (the Edit menu, Undo and Redo; reserved keys)

**Interfaces:**
- Consumes: `applyOperationToText`, `OperationCall` (Task 9); `parseProjectText`; `KeyedFile` (Task 5).
- Produces:
  - `applyProjectOperation(dir: string, call: OperationCall, io?: SettingsIo): Promise<{ inverse: OperationCall } | { problem: string }>`: reads `project.json` fresh at call time; refuses when it has error-severity problems (an `errorWhat`/`errorFix` pair, e.g. "Couldn't save to project.json." / "Fix its errors, then try again.", sent as keys); writes atomically; the watcher's reload follows as for any edit.
  - Project-local: `<project>/.kinetic/prefs.json` in the `KeyedFile` format; creating the folder also writes `<project>/.kinetic/.gitignore` containing `*`, so it never reaches git whatever the project's own ignore file says.
  - Bridge: `project.applyOperation(call: OperationCall): Promise<{ inverse: OperationCall } | { problem: { key: string } }>`; `project.localPrefs(): Promise<Record<string, unknown>>`; `project.setLocalPref(id: string, value: unknown): Promise<void>` (undefined removes)
  - `history.ts`: `applyOp(call: OperationCall, by: "you" | "ai"): Promise<boolean>`; `undo(): Promise<void>`; `redo(): Promise<void>`; `canUndo(): boolean`; `canRedo(): boolean`; `clearHistory(): void`; `subscribeHistory(fn): Unregister`. A refused operation shows a `bad` toast with the problem's text and adds nothing to history.
- [ ] **Step 1: Write the failing tests**
  - `applyProjectOperation`: a broken `project.json` is refused and unchanged on disk; a file edited on disk after the UI loaded it keeps that edit and gains the pref; a failed rename leaves the old file whole.
  - Project-local: `.kinetic/prefs.json` and `.kinetic/.gitignore` (`*`) are created on the first write; an unknown id survives.
  - History: apply, undo, redo round trip; a new apply clears redo; undo after an outside edit of the same pref sets the value from before Kinetic's change.
  - Integration (a test extension registers `test.prefs.flag`, project scope, boolean): set it → `project.json` gains `"prefs": { "test.prefs.flag": true }` and nothing else changes; Ctrl+Z removes it; Ctrl+Shift+Z puts it back; the Edit menu shows Undo and Redo; **Ctrl+Z with focus in the Settings editor-command field undoes the typing and leaves `project.json` alone**.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS; full `npm run check`.
- [ ] **Step 5: Commit** `feat(settings): project and project-local scopes, with undo and redo`.

**As built (Task 10):**
- **The write** (`main/project-write.ts`, `applyProjectOperation(dir, call, io?)`): reads project.json fresh as bytes and decodes them strictly as UTF-8 (bytes that aren't UTF-8 are refused: a lossy decode would damage other members on write). Refuses before the edit when `parseProjectText` + `validateProject(json, BUILTIN_COMPONENTS)` give an error; `unknown-component` is ignored (main doesn't build the project's own components; the worker reports them). Then `applyOperationToText`, a temp file beside the real one (flushed through `durableWrite`), a **second read just before the rename** compared byte for byte with what the edit started from: if another program saved meanwhile, the operation runs again on the new text, up to `ATTEMPTS` (3), then `changedOutside`. Rename retried on EPERM/EBUSY/EACCES (`renameWithRetry`), written through a symlink (realpath), mode kept, folder synced; a read-only project.json is refused up front (`access W_OK`: on POSIX a rename would otherwise replace it). Never throws. Writes run one at a time in `ipc.ts`.
- **Deviation (interface):** the result is `{ inverse } | { problem: ProjectWriteProblem; reason: string }`, not `{ problem: string }`: `problem` is a strings key union (`shared/project-write.ts`, like `Notice`), `reason` the English cause for Output and the diagnostics log. The bridge answers `{ problem, reason? }`. Keys: `noProject`, `unreadable`, `hasErrors`, `readOnly`, `failed`, `changedOutside`, `prefsNotObject`, `undoImpossible` (with `id`), `refused` (anything else). `projectWriteText` makes the toast: `app.error.toast` = `{what} {fix}`, so a toast carries an errorWhat/errorFix pair without gluing text in code (reusable for E23).
- **Main checks a project write like `settings:set`:** `checkScopedWrite` (split out of `checkSettingWrite`) runs on a `setProjectPref` id/value and on `setLocalPref`; the call must be `{ type, payload }` with a plain-JSON payload of at most 1 MiB. Only the app's own window may write.
- **Payload:** `ProjectPayload.prefs` (main, `prefsOf` in `project-session.ts`): the prefs object, {} when none or not an object, absent when project.json couldn't be read (the page keeps what it has).
- **Project-local** (`main/project-local.ts`, `ProjectLocalPrefs`): a `KeyedFile` named `prefs.json` in `<project>/.kinetic` (`KeyedFileName` widened; `readJsonFile`/`KeyedFile.load` gained `createDir`, false here, so opening a project creates nothing). The first write makes `.kinetic` and `.kinetic/.gitignore` (`*`, flag `wx`: a user's file stays). Beyond the plan, for safety: a `.kinetic` or `prefs.json` that is a link, or a `.kinetic` that is a file, is never written through (a shared project can't aim Kinetic's writes outside its folder). Loaded per session in `ipc.ts`; `project:localPrefs`, `project:setLocalPref`.
- **History** (`ui/history.ts`): as the plan, plus `onOperationApplied` (the settings runtime shows an undone pref at once, before the watcher's reload). Undo runs the stored inverse; its answer is the Redo call, so **Redo takes back exactly what Undo did**: after an outside edit of the same pref, Undo sets Kinetic's old value and Redo brings the hand-written value back (not Kinetic's), never losing it. A refused Undo/Redo stays on its stack. Queue: one change at a time; `clearHistory` (open and close) drops in-flight results from the old project. Not kept across a relaunch (the plan doesn't ask for it).
- **Runtime** (`ui/settings/registry.ts`): `Stored` has all four scopes; `setProjectValues` (payload prefs), `setLocalValues`, `clearProjectValues`; project writes go through `applyOp` with the same "in use at once, put back if refused, a re-read meanwhile keeps it" rules; project-local through `project.setLocalPref`.
- **Commands:** `app.undo`/`app.redo` in `defaults.ts`, titles from strings keys (`command.app.undo`/`redo`, "Undo"/"Redo"). `RESERVED_SHORTCUTS` is `["S", "Delete"]`; `Edit` after `File`. **Beyond the plan (no content shifts):** `MenuBar.tsx` keeps the Edit title while a project is open, items greyed, so the menus after it don't move as history fills and empties.
- **Kit snapshots changed (boundary note for Task 13):** the showcase renders the real menu bar with a project open, so the always-there Edit title shows in `kit-rest.png` and `kit-focus.png` (Linux baselines updated, nothing else in them changed). drag-dock also changes these baselines: on the Task 13 merge, take either side and regenerate with `npm run kit:snapshots -- --update`, then check the Edit title is there.
- **Deviation (extension API):** `ApiCategory` is unchanged (the API isn't touched before Task 13). `host.ts`'s compile-time check is now "every API category is a command category, and only `Edit` is the app's own". **Task 14 decides** whether extensions may add to Edit.
- **Literal guard:** `commands/defaults.ts` count 10 → 12 (the two `category: "Edit"` lines; categories are swept in Task 19). Titles use keys, so no other new finding.
- **Test hook:** `__kineticTest.settings` (`registerSetting`, `setValue`, `getValue`) stands in for the extension door until Task 14.
- **Tests:** `test/unit/project-write.test.ts` (19: hand-written layout kept, byte-exact undo, invalid JSON, schema error, own components, non-UTF-8, missing file, an edit before the call, an editor saving between temp write and rename, a file that keeps changing, failed rename, busy rename retried, read-only file, read-only folder, mode, symlink, undo-impossible, non-object prefs, generic refusal), `project-local.test.ts` (7), `history.test.ts` (9), `settings-runtime.test.ts` (+5 project scopes), `settings-ipc.test.ts` (+3), `commands.test.ts` (reserved keys), `integration/app-project-prefs.test.ts` (set, Ctrl+Z, Ctrl+Shift+Z, Edit menu; Ctrl+Z in the editor-command field).
- **New owner-facing text (for the review list):** "Undo", "Redo" (menu); error toasts (what + fix): "Couldn't save the change to project.json." + "Fix its errors, then try again." / "It's read-only. Make it writable, then try again." / "Check that its folder can be written to and the disk has space." / "Make “prefs” in it an object, such as {}." / "Details are in Output."; "Couldn't read project.json." + "Check that it exists and is a text file, then try again."; "project.json kept changing while Kinetic saved." + "Wait for the other program to finish, then try again."; "Couldn't change “{id}”: undo can't put its current value back." + "Fix its value in project.json, then try again." (wording changed in the Task 10 review); "Couldn't save the change." + "Open the project, then try again.". Output line (English): "Change not saved: {reason}".
- **What Task 11 must know:** `checkScopedWrite(scope, id, write)` in `main/settings.ts` is the one per-id check (scope, core schema, `kinetic.` ids, id shape, plain-JSON caps); import should reuse it per id to decide skipped vs applied. Project prefs and project-local values are never part of an export (they live in the project). `app.error.toast` is there for an error toast with what + fix. The history is project-only: settings import's Undo stays its own `restore` toast action, not Ctrl+Z.

- **After review (Task 10):**
  - **I1:** `readJsonFile` ignores a leading UTF-8 BOM (settings.json, machine.json, state.json and project-local alike). It takes `{ createDir, setAside }`; project-local loads with both false, so a damaged `.kinetic/prefs.json` is never moved (new `JsonRead` kind `broken`) and opening a project creates nothing. `ProjectLocalPrefs.load` returns `{ prefs, notice }`; main shows the notice as a toast (`project.local.notice.damaged` / `.unreadable`).
  - **I2:** while the file is memory-only (damaged, unreadable, a link at load), `set` reads it again first and **rejects** if it still can't be used; it never reports success without writing. Every rejection is a `LocalPrefsError` whose message is a strings key (`project.local.unreadable` / `notFolder` / `failed`, in `ProjectWriteProblem`); main logs the cause and rethrows the bare key; the page strips Electron's wrapper (`ipcMessage`), and `projectWriteProblemOf(key)` turns it into the toast's problem.
  - **M1:** temp names are unique (counter + random), and calls on one real file run one at a time inside `applyProjectOperation`, so two concurrent calls both land (tested). The instant between the last read and the rename stays open and documented (reviewer's wording kept).
  - **M2:** Ctrl+Z, Ctrl+Shift+Z and Ctrl+Y are reserved for everyone except `app.undo`/`app.redo` (`KEY_OWNERS`). **Ctrl+Y is a second Redo on every system** (coordinator's call), through the new `Command.altShortcuts` (keys that run a command without showing in menus). The default commands register in `main.tsx` before any extension starts (no longer in `startShell`); Undo/Redo titles are read when shown, since that is before the language loads. An extension binding one of the keys fails to start with its warning toast; the shell starts (contract test).
  - **M3:** `applyProjectOperation` takes an `InverseCheck`; `ipc.ts` runs `checkScopedWrite` on the inverse before writing, and an inverse it would refuse refuses the change as `undoImpossible` (tested with a schema-failing hand-written value).
  - **M4:** every open payload marks the project open (`markProjectOpen`), so writes reach main and give its reason.
  - **Text (coordinator's calls):** "project.json changed again while saving." (re-review 1: now "Another program kept changing project.json."; the old one had no subject for "saving"); "Check that it exists and is UTF-8 text, then try again."; new: "This project's local settings file is damaged; using defaults", "This project's local settings couldn't be read; using defaults", "Couldn't save this project's local setting." with "Fix or delete .kinetic/prefs.json, then try again." / "Make .kinetic in the project a plain folder, then try again." (re-review 1: now "Make .kinetic a plain folder with no links in it, then try again.", which also covers a linked prefs.json) / "Check that .kinetic can be written to and the disk has space."
  - **Re-review 1 (Task 10):** R1 `ProjectLocalPrefs` has one queue per instance around the folder check, the re-read and the write, so concurrent `set()` calls run in order and each reports what was saved; `mkdir` tolerates EEXIST and checks the folder kind again; `writeJsonAtomic`'s temp names get the counter + random suffix too (all keyed files). Tested: fixed-then-three-at-once and three first writes with no `.kinetic`. Minor: a throwing `checkInverse` gives `refused`, never a throw. `setLocalPref` now answers with every stored value (deviation from `Promise<void>`), and the runtime takes them, so a recovered file's values reach the page.
  - **Re-review 2 (Task 10):** R2 the stored values a project-local write answers with are applied only while that write is still the latest for its setting and its project is still open (`projectEra`, bumped by `clearProjectValues`); tested with a write in flight across a project open.
  - **Re-review 3 (Task 10):** R3 `ProjectLocalPrefs.load` waits for the last write queued for the same folder (any instance) before reading, so a reopen while the previous session's write is in flight keeps both writes (tested).
  - **For Task 16:** a project-local `setValue` rejects with a bare key; show it with `projectWriteText(projectWriteProblemOf(message))`.

### Task 11: Settings import and export

**Risk:** High. Imports and exports settings files.

**Files:**
- Create: `apps/desktop/src/main/settings-transfer.ts`
- Modify: `apps/desktop/src/main/ipc.ts`, bridge, preload; `apps/desktop/src/ui/commands/defaults.ts` (`app.settings.export` "Export Settings…", `app.settings.import` "Import Settings…", category File)
- Test: `apps/desktop/test/unit/settings-transfer.test.ts`, `apps/desktop/test/integration/app-settings.test.ts` (extend)
- Modify: `docs/guide/settings.md`

**Interfaces:**
- Consumes: `SettingsStores`, `CORE_SETTINGS`, `schemaOf`.
- Produces:
  - Export file: `{ "kind": "kinetic-settings", "version": 1, "app": "<app version>", "values": { …non-default user-scope values } }`, UTF-8, LF, default name `kinetic-settings.json`. Machine settings, state and project prefs are never written.
  - `exportSettings(stores: SettingsStores): string` (pure text) and `importSettings(stores, text: string): Promise<ImportResult>`
  - `interface ImportResult { applied: string[]; kept: string[] /* unknown owner-prefixed ids, stored for an extension not installed yet */; skipped: { id: string; reason: string }[]; previous: { id: string; had: boolean; value?: unknown }[] }`
  - Bridge: `settings.exportTo(): Promise<{ path: string } | { cancelled: true }>` (save dialog); `settings.importFrom(): Promise<ImportResult | { cancelled: true } | { problem: { key: string } }>` (open dialog; file at most 1 MiB); `settings.restore(previous: ImportResult["previous"]): Promise<void>`
  - Import merges: only ids in the file change. After import, an `ok` toast with an **Undo** action (calls `restore`); skipped and kept ids are written to Output, one line each.
- [ ] **Step 1: Write the failing tests**
  - Round trip: change three user settings, export, reset all, import → the same values; `previous` restores the state before import.
  - A file with an unknown core-looking id `kinetic.x.y`, a bad uiScale and `acme.a.b` → bad and unknown core ids skipped with reasons, `acme.a.b` kept, the rest applied.
  - **A file carrying `kinetic.editing.editorCommand` → skipped ("set on each computer"), the machine value unchanged.**
  - A file written on Windows (CRLF, UTF-8 BOM) imports the same as the LF one.
  - Not JSON, `kind` missing, or over 1 MiB → nothing changes, `problem` returned.
  - Export never contains machine values, state or values equal to their defaults.
  - Integration: run "Export Settings…" with the dialog stubbed by the test hooks, then "Import Settings…" on the written file → `ok` toast ("Settings imported", no period) with Undo; Undo restores.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS; full `npm run check`.
- [ ] **Step 5: Commit** `feat(settings): import and export user settings`.

**As built (Task 11):**
- **Main** (`main/settings-transfer.ts`): `exportSettings(stores, appVersion)`, `importSettings(stores, text)` → `ImportResult | { problem }` (deviation: a problem is an answer, not a throw), `restoreSettings(user, previous)`, `readImportFile(path)`, `writeExportFile(path, text, io?)` (atomic, through the new `writeTextAtomic` in `keyed-file.ts`, which `writeJsonAtomic` now uses), and `SettingsTransfer` (the bridge's session object). `SettingsService` gained `userStore` and `announce(scope, ids)`.
- **Untrusted file:** opened with `O_NONBLOCK`, `fstat` on the handle before any read: a regular file only (folder, /dev/zero, FIFO refused at once), size ≤ 1 MiB, read at most cap + 1 bytes, strict UTF-8. Then JSON (BOM stripped; CRLF is whitespace) with `kind` `"kinetic-settings"`, an integer `version` ≥ 1 (a future one is read per id) and a `values` object.
- **Per id** (`verdict`): `checkScopedWrite("user", …)` after an iterative depth check (≤ 100 levels: a deeper value would pass `JSON.stringify` but break `structuredClone` in `settings.all()`, measured). Machine core ids → skipped "set on each computer, never imported"; project and project-local core ids → "kept in each project"; unknown `kinetic.` → "not a setting in this version of Kinetic"; other valid ids → kept; `Object.prototype` names (`__proto__`, `constructor`, `toString`) and malformed ids → "not a setting id". **Bare v1 keys** (beyond the plan, from Task 5's "export must keep them"): exported, and kept on import (`/^[A-Za-z][A-Za-z0-9]*$/`, ≤ 64 KiB) unless they are a 0.6 name with a new home (`isMovedV1Key` in `settings-migrate.ts`: `editorCommand`, `uiScale`, `recent`… → skipped), so a backup round trip loses nothing and a crafted `editorCommand` can't land anywhere. All accepted ids in one `setMany` (one atomic write); an empty result writes nothing.
- **Export** leaves out machine values (even one hand-placed in settings.json), state, project prefs, defaults (compared after `resolveValue`), stored values the setting can't use and garbage keys; a well-formed language code without a file is still exported (the user's choice). Ids sorted.
- **Restore** (deviation in safety, same signature): main remembers each import's `previous` and `settings:restore` accepts only one of those lists (compared as JSON), once; a made-up list is refused, so the page can't write e.g. the editor command through it. Exact: stored bad values come back as stored; ids absent before are removed.
- **Bridge:** `settings.exportTo()` → `{ path } | { cancelled } | { problem }` (deviation: plus `problem`, `settings.export.failed`); `importFrom()`; `restore(previous)`; all three `requireUi`. Pickers are `BridgeServices.settingsFiles` (`systemSettingsFileDialogs`: save dialog with `showOverwriteConfirmation` for Linux, default `Documents/kinetic-settings.json`). Test hook: `launchApp({ settingsFile })` → `KINETIC_TEST_SETTINGS_FILE` (driver only) → `WindowAppOptions.settingsFile`, honoured only with the test hooks. The file's `app` is the version the window shows (`reportedAppVersion`).
- **Page** (`ui/settings/transfer.ts`, commands in `defaults.ts`, File, titles read when shown): toasts as below; each kept and skipped id is one Output line (`source: "Settings"`, English). Literal guard: `commands/defaults.ts` 12 → 14 (the two `category: "File"`).
- **Carried item:** `ProjectLocalPrefs`' `lastWrite` is keyed by the project folder's realpath (+ `.kinetic`), so a project opened through a symlinked path waits for the last write too (test).
- **Tests:** `test/unit/settings-transfer.test.ts` (51: round trip, exact restore, merge, unknown/bad/editor command, CRLF+BOM, 18 malformed shapes, > 1 MiB, future version, `__proto__`/`constructor`, 200 000-deep nesting, wrong types, long id, bare keys, project scope, empty, failed save; reading: cap, exactly 1 MiB, non-UTF-8, missing, folder, symlink, /dev/zero, FIFO; atomic export), `settings-transfer-ui.test.ts` (11), `settings-ipc.test.ts` (+6), `project-local.test.ts` (+1), integration `app-settings.test.ts` (export, reset, import, Undo).
- **New owner-facing text:** menu "Export Settings…", "Import Settings…"; toasts "Settings exported", "Settings imported", "Settings imported; the skipped ones are listed in Output", "No settings imported; the reasons are in Output", "Import undone"; button "Undo"; error toasts (what + fix): "Couldn't export settings." + "Choose a folder you can write to, then try again."; "That file is too large to be a settings file." / "That file isn't a Kinetic settings file." + "Choose a file made by exporting settings from Kinetic."; "Couldn't read that file." + "Check that it still exists and you can open it."; "Couldn't save the imported settings, so nothing changed." / "Couldn't undo the import." + "Check that the disk has space and isn't read-only.". Output lines (English): "Settings import kept {id} for an extension that isn't installed", "Settings import skipped {id}: {reason}", "Settings import: the file holds no settings".
- **After review (Task 11):**
  - **I1:** a file holds at most 1000 ids (`MAX_IMPORT_IDS`; more → `settings.import.tooMany`, "That file holds too many settings to import."). Main announces an import or its Undo once (`settings:changed` with no id; `SettingsService.announce(scope)`), and the page coalesces re-reads (`readAgain`: one in flight, at most one more after it). Output gets at most 20 lines per import (`MAX_IMPORT_LINES`), then "Settings import: …and N more". The review's many.mts is a test: each 1 MiB flood is refused at once and later writes stay fast.
  - **I2 (coordinator's semantics):** Undo restores only ids that still hold the imported value (compared as JSON; `ImportDone.written`, kept in main, never sent to the page); the others keep their newer value, are listed in Output ("Settings import undo kept {id}: changed since the import") and the toast is "Import undone, except settings you changed since". The "before" values are read inside the `KeyedFile` write queue (`KeyedFile.update(fn)`, new), so a write in flight can't skew them. `restore` answers `{ left }`. Tested: a change after import survives; a reset after import stays; two imports undone in either order; an import racing a write; two imports at once; a restore in a new session is refused.
  - **M1:** the restore entry is taken out before the write and put back if it fails (tested: two restores of one list at once, a failed write retried). **N5:** the last 20 imports only (`MAX_RESTORABLE`).
  - **M2:** an export over 1 MiB pretty-printed is written compact (one line); over 1 MiB even compact is refused (`settings.export.tooLarge`: "Couldn't export settings: together they're over 1 MB." / "Delete some saved layout presets, then try again."). `exportSettings` returns `{ text } | { problem }`.
  - **M3:** a well-formed language code is applied on import without its file. **M4:** the page splits `kept` with its registry (installed: no line; unknown extension: "…for an extension that isn't installed"; bare key: "Settings import kept {id} from an older Kinetic"); ids cut at 80 characters with "…", control characters escaped; skip reasons no longer repeat the id. **N1:** export leaves out 0.6 names with a new home.
  - **M5:** `Command.group` (menu sections, separator between; `menuSections` in the command registry, drawn by `MenuBar.tsx`); Export and Import Settings are group 1, after the project items. Settings… placement stays for Task 19. **Superseded** by the owner decision below (palette only).
  - **Copy:** "Some settings imported; Output lists the skipped ones" (replaces "Settings imported; the skipped ones are listed in Output"). New: the tooMany, export tooLarge and "Import undone, except settings you changed since" texts above.
  - **Test helper:** `AppHarness.zoom()` (the page's zoom factor); app-settings' `click` scales by it, and the import test is back on Interface Size, which checks it.
- **Owner decision (re-review 1):** Export and Import Settings are in no menu-bar menu: next to project and video export they mixed user things with project things. They are palette commands only (`Command.menu: false`; `menuCommands` in the command registry leaves them out, and a menu with only such commands isn't shown), and Task 16 adds them to the Settings dialog's ⋯ menu. The M5 `group` field is gone (nothing else needed it). Nits: `KeyedFile.update` counts only the write as a failed save (a throwing `fn` rejects without the notice); a failed re-read still runs the read a later change asked for. Literal guard unchanged (the two `category: "File"` lines stay: the palette shows the category; Task 19 sweeps categories).
- **What Task 12 must know:** nothing in the registry changed. The generated doc could mention that only user-scope settings travel in an export (the Scope column says it).

### Task 12: The generated settings doc

**Risk:** Low. The generated settings doc.

**Files:**
- Modify: `scripts/docs/generate.ts` (a generator for `docs/generated/settings.md`)
- Create: `docs/generated/settings.md` (by `npm run docs:gen`, never by hand); doc map (desktop area)
- Test: `scripts/docs/test/` (follow the existing generator tests)
- Modify: `docs/guide/settings.md` (links to the generated doc)

**Interfaces:**
- Consumes: `CORE_SECTIONS`, `CORE_SETTINGS`, `agentAccessOf`, `en`.
- Output: one table per section (App tab first, then Project), columns: Setting (English title), Id, Scope, Type (from `kind`: range and unit, options, max length), Default, Applies, Agent. Language options read "the locale files present (English)".
- [ ] **Step 1: Write the failing test**: the generated text contains a row for every core setting, the editor command shows scope `machine` and agent `blocked`, and adding a setting to `CORE_SETTINGS` without regenerating fails `docs:check`.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement**, then `npm run docs:gen`.
- [ ] **Step 4: Run** → PASS; full `npm run check`.
- [ ] **Step 5: Commit** `docs(settings): generate the settings reference from the registry`.

**As built (Task 12):**
- `settingsMarkdown(settings = CORE_SETTINGS, sections = CORE_SECTIONS)` in `scripts/docs/generate.ts` writes `docs/generated/settings.md` (linked from `docs/README.md` and `docs/guide/settings.md`, in the desktop area of the doc map; step 5 of the guide's "How to add a setting" says to run `npm run docs:gen`). It reads `CORE_SETTINGS` when it runs, so a setting pushed onto it without regenerating fails `docs:check` (pinned in `scripts/docs/test/generate.test.ts`, 5 new tests). Nothing existed before: no generated settings doc, no Scope column.
- Columns as planned. Type: `on or off`; `number, 80%–200%, step 1%` (a `%` value ×100), `1 MB–50 MB, step 1 MB`; enum options as their English title or `name`, with the value; the language setting reads "one of the locale files present (English)"; `text, at most N characters`; `JSON (no control in the dialog)`. Default: `on`/`off`, numbers with their unit, `(empty)` for "", JSON otherwise. Applies defaults to `live`, Agent through `agentAccessOf`. Sections ordered App tab then Project, by `order`; a section with no settings (Video) gets its heading and "No settings yet." The intro says only `user` settings travel in an exported file.
- The generator uses `CORE_SETTINGS`, not `coreSettings(codes)`: the language row would otherwise change with the locale files present. Extension settings (Task 14) are not in it; a later task can add a section per in-tree extension if wanted.
- **Palette category of Export and Import Settings (owner asked to keep user-level items apart):** left as `File`. `CommandCategory` has no app-level category (File, Edit, View, Window, Playback, Help, Layout), and Settings… itself (`app.settings`) is `File` too; any existing one (Edit, Window, Help) would split the settings commands without separating user from project items. Task 19, which sweeps categories into keys, should add one (e.g. "Settings" or "App") for `app.settings`, `app.settings.export` and `app.settings.import`.

---

## ▲ Boundary: everything below waits until drag-dock has merged to main ▲

### Task 13: Merge main after drag-dock

**Risk:** High. Merges main after drag-dock.

**Precondition:** `git log origin/main` contains the drag-dock merge. If it does not, stop and report; do not merge `origin/drag-dock` directly.

**Files (expected conflicts and their resolution):**
- `apps/desktop/src/shared/settings-schema.ts`: drag-dock adds `safeZonesShowOptional` to the v1 schema. Keep it in `SettingsV1Schema` (optional) and keep `StateSchema`'s `safeZonesShowOptional: z.boolean().default(true)` from Task 5; Task 5's mapping already moves it to state.
- `apps/desktop/src/shared/bridge.ts`, `apps/desktop/src/ui/preload.ts`, `apps/desktop/src/main/ipc.ts`: keep both sides (drag-dock's `library.safeZones()`; this branch's settings, state, strings and project calls).
- The drag-dock chooser writes `safeZonesShowOptional` through the old `window.kinetic.settings.update`: repoint it to `window.kinetic.state.update` (Task 18 turns it into a setting).
- `apps/desktop/src/ui/commands/registry.ts`, `apps/desktop/src/ui/commands/defaults.ts`, `apps/desktop/src/ui/store.ts`: keep both.
- `docs/doc-map.json`, `docs/README.md`, `docs/guide/app-shell.md`, `docs/guide/look.md`: keep both.
- Test: the whole suite.

- [ ] **Step 1:** `git fetch origin && git merge origin/main` (a merge commit; never rebase a pushed branch).
- [ ] **Step 2:** Resolve as listed. Add a test case to `settings-migrate.test.ts`: a v1 file from a drag-dock build with `safeZonesShowOptional: false` → state keeps `false` (the fixture already has it; confirm it passes after the merge).
- [ ] **Step 3:** The full `npm run check`, plus `npm run kit:snapshots` (must pass unchanged: no kit change on this branch yet).
- [ ] **Step 4:** Commit the merge (`chore: merge main after drag-dock`), push.
- **As built, before the merge (go to frame, #29, merged into this branch):** `feat/go-to-frame` changes kit files that drag-dock also changes. A trial merge (`git merge-tree --write-tree origin/drag-dock feat/go-to-frame`) conflicts in five files; resolve them this way:
  - `apps/desktop/src/ui/look/kit/Tooltip.tsx`: drag-dock moves the tip bubble into a portal; this branch adds `showOnClick`, `disabled`, `aria-keyshortcuts`, the description that is skipped when the title repeats the name, its `aria-hidden` hidden copy and the watcher that keeps the id on the control. Keep both header paragraphs. Imports: `useEffect, useId, useLayoutEffect, useRef, useState` from react, plus `createPortal` from `react-dom`. Render `{children}`, then this branch's hidden copy inside the anchor (not in the portal), then drag-dock's `{open && createPortal(<div …>, …)}` with this branch's `aria-hidden="true"` on the `role="tooltip"` div. drag-dock's `IconButton tooltip={false}` (the dialog Close, the Toast Dismiss) just gets no description.
  - InlineNumber's error bubble must move to the same portal. Why: it is a `position: fixed` `.k-tip` placed with `placeTip` in window coordinates, inside the dock group and `.k-transport-time` (`overflow: clip`), so a transformed or clipping ancestor (a sliding group) moves or clips it, which is drag-dock's own reason for the portal. Export one helper from Tooltip, `tipLayer(anchor: Element | null): Element` (`anchor?.closest("dialog[open]") ?? document.body`), use it for the tooltip, and render the bubble as `createPortal(<span id={`${id}-error`} role="alert" className="k-tip k-inline-num-error" …>, tipLayer(box.current))`; the input's `aria-describedby` still reaches it. Add a test to `app-go-to-frame.test.ts`: the bubble's parent is `document.body` and it sits under the input inside a transformed, clipping container (copy drag-dock's test of that name in `app-look.test.ts`).
  - `apps/desktop/test/unit/look-kit.test.ts`: each side removed one opt-out. Remove both lines in both hunks: `"panels/preview/GoToFrame.tsx: <form"` (removed here) and `'layout/dockview-adapter.ts: const x = document.createElement("button");'` (removed by drag-dock).
  - `docs/guide/look.md`: the opt-out sentence lists neither item: the preview's pointer zoom and pan surface, the menu bar, the frame scrub bar and the command palette list, in drag-dock's wording for the rest.
  - `kit-rest.png`, `kit-focus.png`: take neither side; run `npm run kit:snapshots -- --update` on the resolved tree and check the diff shows both InlineNumber in the showcase and drag-dock's kit changes. (This replaces Step 3's "must pass unchanged".)
  - Expect drag-dock tests to fail under the Space rule (Space and Enter go to a control only when the keyboard focused it): tests that `.focus()` a control from script after a mouse event and then press Space or Enter, such as the `.k-menubar-btn` test in drag-dock's `app-look.test.ts` (about line 846) and possibly the `.dv-tab.focus()` tests in `app-layout.test.ts` (about lines 308–409). Switch them to `tabInto`, as commit 3d8f29a did here; that is not a product bug. Check that drag-dock's "tooltip in an open modal dialog" test still passes with the hidden copy inside the anchor.
  - Then run each alone: app-look, app-layout, app-drag, app-go-to-frame, app-space-rule; plus `npm run kit:snapshots` and `npm run check:fast`.
  - After merging drag-dock, every layout that is saved (state `layout`, presets, and any new persisted snapshot such as a safe-zone or focus layout) must go through `layout.serialize()` or `plainLayout()`; main refuses `toJSON()` output with `undefined` in it. Conflicts at f2873da are only in the kit (Tooltip.tsx, look-kit.test.ts, look.md, kit-focus and kit-rest PNGs); `layout/api.ts` merges cleanly.

### Task 14: The extension API door (kineticApi 0.4.0)

**Risk:** High. The extension API's security boundary.

**Files:**
- Modify: `apps/desktop/src/ui/extension-api/index.ts`, `apps/desktop/src/ui/extension-api/host.ts`; `npm run api:snapshot`
- Modify: `apps/desktop/src/ui/extensions/check-count/`, `apps/desktop/src/ui/extensions/sandbox-status/` (their text through `api.t`; keys `check-count.*` and `sandbox-status.*` in the core `en.ts`)
- Create: `apps/desktop/test/contract/settings.contract.test.ts`, `apps/desktop/test/contract/strings.contract.test.ts`; Modify: `apps/desktop/test/contract/toast-copy.contract.test.ts`
- Modify: `docs/guide/app-shell.md` (extension recipe), `docs/guide/settings.md`, `docs/guide/strings.md`, `docs/decisions/0007-extension-api.md` addendum (what 0.4.0 added), CLAUDE.md "How to add one" (a setting and strings from an extension)

**Interfaces:**
- Consumes: the UI runtime (Task 7), `lintEntry` (Task 2), `formatMessage` (Task 1).
- Produces (in the API file; no import but React's types):
  - `KINETIC_API_VERSION = "0.4.0"` (one minor above main's; if main is not at 0.3.0, use main's minor + 1)
  - `type ApiText = string & { readonly __uiText: unknown }` (structurally the kit's text type)
  - `type ApiSettingKind` = the same union as `SettingKind` without `json`
  - `interface ApiSettingsSection { id: string; title: string /* a strings key */; tab: "app" | "project"; order?: number }`
  - `interface ApiSetting { id: string; section: string; scope: "user" | "machine" | "project" | "project-local"; kind: ApiSettingKind; default: unknown; title: string; description?: string; keywords?: readonly string[]; applies?: "live" | "restart"; agent?: "allowed" | "ask" | "blocked" }`
  - `KineticApi` gains: `registerSettingsSection(s: ApiSettingsSection): Unregister`; `registerSetting(s: ApiSetting): Unregister`; `settings: { get(id: string): unknown; subscribe(id: string, onChange: () => void): Unregister; set(id: string, value: unknown): Promise<void> /* own ids only */ }`; `registerStrings(locale: string, entries: Record<string, { text: string; slot: string; note: string }>): Unregister` (keys must start with the owner; English must be registered before another locale; every English entry must pass `lintEntry`, or the call throws listing the findings); `t(key: string, values?: Record<string, string | number>): ApiText` (own keys only; core keys under the owner prefix count as own).
  - `toast(text: ApiText, tone?)`, `ApiPanel.title: ApiText`, `ApiCommand.title: ApiText` (breaking; allowed in 0.x).
- [ ] **Step 1: Write the failing contract tests**
  - `api.registerSetting` with an id not starting `<owner>.` throws; a valid one appears in `listSettings()`; unregistering hides it and keeps its stored value; registering again restores it.
  - A project-scope extension setting set through `api.settings.set` writes a `setProjectPref` operation that Ctrl+Z undoes.
  - `api.settings.set` on another owner's id rejects; `api.settings.get("kinetic.appearance.uiScale")` reads.
  - `api.registerStrings("en", { "ext.hi": { text: "Hello!", slot: "toast", note: "x" } })` throws naming `banned`; a clean entry registers; `api.t("ext.hi")` returns it; `api.t("kinetic.x")` from owner `ext` throws.
  - The surface snapshot test passes after `npm run api:snapshot`, and the version test sees 0.4.0.
- [ ] **Step 2: Run** `npm run test:contract` → FAIL.
- [ ] **Step 3: Implement**; move the two in-tree extensions' text to keys.
- [ ] **Step 4: Run** → PASS; full `npm run check`.
- [ ] **Step 5: Commit** `feat(api)!: settings and strings through the extension api (0.4.0)`.

### Task 15: Kit: typed text slots and the segmented control

**Risk:** Medium. Kit text slots and the segmented control.

**Files:**
- Create: `apps/desktop/src/ui/look/kit/text.ts` (`Text<S>`), `apps/desktop/src/ui/look/kit/SegmentedControl.tsx`
- Modify kit props: `Button.tsx` (`tooltip`), `IconButton.tsx` (`label`), `Dialog.tsx` (`title`; its close label from `t`), `EmptyState.tsx` (`title`, **`body` becomes `hint`**, `action`), `Toast.tsx` (`text`, action `label`), `Notice.tsx` (`text: Text<"notice">`, or `{ what: Text<"errorWhat">; fix?: Text<"errorFix"> }` for `tone="bad"`), `Tooltip.tsx` (`title`), `TextField.tsx`, `NumberField.tsx`, `Slider.tsx`, `Select.tsx`, `Checkbox.tsx`, `Toggle.tsx`, `Fieldset.tsx`, `Menu.tsx` (labels, hints, placeholders, errors)
- Modify: `apps/desktop/src/ui/look/kit/Menu.tsx` (a checked item: `checked?: boolean` drawn as a check mark, `role="menuitemcheckbox"` with `aria-checked`), for exemplar E02 ("Full Screen", checked when on)
- Modify: `apps/desktop/src/ui/look/kit.css`, `apps/desktop/src/ui/look/KitShowcase.tsx` (segmented control, a checked menu item; demo text through `userText`); kit snapshots
- Test: `apps/desktop/test/unit/look-kit.test.ts`, `apps/desktop/test/unit/kit-controls.test.ts` (extend); `apps/desktop/test/unit/kit-text.test.ts` (new, type-level with `expectTypeOf`)
- Modify: `docs/guide/look.md` (the slots, the new primitive, following "How to add a kit primitive")

**Interfaces:**
- Produces:
  - `type Text<S extends Slot> = UiText<S> | UiText<"data"> | ApiText | LegacyText`, with `type LegacyText = string` **as a transitional member, deleted in Task 20** (its deletion is what proves the sweep is complete).
  - Slot per prop: Button/IconButton/Toast action label → `button`; Dialog title, Fieldset legend → `title`; field labels → `label`; placeholders → `placeholder`; hints → `description`; field errors → `errorWhat`; Tooltip → `tooltip`; EmptyState → `emptyTitle` / `emptyHint`; Toast → `toast`; Notice → `notice` or `errorWhat`/`errorFix`.
  - `SegmentedControl<V extends string>({ label: Text<"aria">; options: readonly { value: V; title: Text<"label">; disabled?: boolean; disabledReason?: Text<"tooltip"> }[]; value: V; onChange(v: V): void })`: a `radiogroup` with arrow-key movement; fixed segment widths (the widest option sets all), so a disabled or selected segment never changes size.
- [ ] **Step 1: Write the failing tests**
  - Type tests: once `LegacyText` is removed in a scratch type test (`// @ts-expect-error` on `EmptyState title="x"` against a version of `Text` without it), a literal is rejected and `t("…emptyTitle key")` is accepted; a `toast`-slot key is rejected for `EmptyState.title`.
  - SegmentedControl: arrow keys move and select; a disabled segment is skipped and shows its reason as a tooltip; both segments have the same width.
  - Menu: a checked item has `aria-checked="true"` and the check mark; toggling it does not change the item's width.
  - The look guards pass with no new opt-out.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.** Update call sites of `EmptyState.body` to `hint`.
- [ ] **Step 4: Run** → PASS. Then `npm run kit:snapshots -- --update`, look at the report, publish it for the owner (artifact), and the full `npm run check`.
- [ ] **Step 5: Commit** `feat(look): typed text slots and a segmented control in the kit`.

### Task 16: The Settings dialog: tabs, sections and rows

**Risk:** Medium. The Settings dialog, built from the owner's option A (see below).

**Owner decision (2026-12-02, issue #22): option A, the section list.** Build from the mock the owner picked: look page https://claude.ai/artifact/BWsjSAvJQWZUsGPhjgvuPb, saved at `video-app/.superpowers/sdd/settings-strings/settings-dialog-look.html`.

UI task: load the design skills. The dialog replaces today's two bespoke sections.

**Files:**
- Rewrite: `apps/desktop/src/ui/shell/SettingsDialog.tsx`; Create: `apps/desktop/src/ui/settings/SettingRow.tsx`, `apps/desktop/src/ui/settings/controls.tsx`, `apps/desktop/src/ui/settings/settings.css`
- Modify: `apps/desktop/src/ui/commands/overlays.ts` (`openSettings(target?: { tab?: Tab; settingId?: string })`; the old `SettingsSection` type goes), callers of `openSettings("editor")` (→ `{ settingId: "kinetic.editing.editorCommand" }`)
- Modify: `apps/desktop/src/ui/look/kit/Dialog.tsx` only if a fixed-size variant is missing (`size="settings"`: fixed width and height from tokens, clamped to the window)
- Test: `apps/desktop/test/integration/app-settings.test.ts` (rewrite), `apps/desktop/test/unit/settings-dialog.test.ts` (rewrite)
- Modify: `docs/guide/settings.md`, `docs/guide/app-shell.md`

**Behaviour (spec §4, Addendum 2):**
- Fixed-size dialog. Header: App | Project `SegmentedControl` (Project disabled with its reason when no project is open). Left: the tab's sections, fixed width, each with a badge slot for its count of changed settings. Right: the section's rows in a fixed-height scroll pane with a stable gutter.
- Row grid, fixed columns: changed dot (default value in its tooltip), label, control, badges (`restart`, `this computer` for machine scope, `history` for a changed project row, `extension` with the owner in the tooltip), reset button. The dot, badge and reset slots are always reserved; an error line has a reserved height under the control. `description` is the label's tooltip and accessible description, never a sentence on screen.
- Controls derived from `kind` (spec §3.2): boolean → Toggle; enum with 2–4 options → SegmentedControl, 5+ → Select; number → Slider + NumberField (Interface size keeps its live preview while dragging); string → TextField saved on blur or Enter when valid; `json` → no row.
- Project tab: Video (width × height, fps, duration, background) as read-only rows until M3 brings `updateSettings` (owner decision 2), then project and project-local settings by section.
- Live apply, no Save. Done closes. Reset applies at once with an Undo toast; a project reset is an operation (Ctrl+Z also works).
- A dialog-level ⋯ menu: Reset All (Undo toast), Export Settings…, Import Settings… (the Task 11 commands), as the approved option A mock shows. **Owner (Task 11 re-review): this ⋯ menu and the Ctrl+K palette are their only places; they are in no menu-bar menu** (the commands are `menu: false`).
- The old hint sentences go (Interface size's live preview and the editor presets' buttons say it).
- [ ] **Step 1: Write the failing tests** (integration at 1280×800 and 2259×1271)
  - Interface size 150 % applies live and persists; Reset brings 100 % with an Undo toast that restores 150 %.
  - Editor command without `{file}` shows the error in its reserved line and is not saved; the Kate preset fills it.
  - **No shift:** the dialog's rect and every row's rect are identical before and after: switching App → Project → App, an error appearing and clearing, a setting becoming changed (dot and section badge), a reset.
  - With no project open, Project is disabled and its tooltip names why; with one open, Video shows the project's values.
  - "Choose an editor" opens the dialog on the editor command with focus in its field.
  - Escape closes and focus returns.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.** Every word through `t` (the folder is in `ENFORCED`). The dialog's own text follows exemplars E23 (save-failure toast), E28 (Interface Size has no hint) and E29 (the Editor Command hint) verbatim; labels are Title Case ("Interface Size", "Editor Command").
- [ ] **Step 4: Run** → PASS; full `npm run check`. Publish an owner review page (artifact, laptop first): screenshots of both tabs at both sizes, a changed row, an error, the ⋯ menu.
- [ ] **Step 5: Commit** `feat(settings): the settings dialog built from the registry`.


**Review note (from Tasks 6 and 7, M3):** one failed save can show two toasts: E23 ("Couldn't save Interface Size.") from the dialog, and main's `settings.notice.saveFailed` for the same failure. Decide here, before following E23: for example, main's notice only for state writes and saves the page didn't ask for, with each caller reporting its own failed `setValue` (then the report viewer needs its own toast). Move `SettingsDialog.tsx` and Dock's presets onto the runtime (`ui/settings/registry.ts`); see Task 7, As built.

**Review note (from Task 4):** the App tab's Layout section holds only `kinetic.layout.presets`, a `json` kind with no control, so it would show as an empty titled section. Decide here: a small custom control (the preset names, each with Delete) or hiding a section with no visible rows. Pin the choice with a test either way.
**Review notes (from Task 8):**
- n1: a stored language without a file is `isBad` on the page, and the start toast already says so. The language row must not add a second "unusable value" mark or message, and shows each option's `name` as is (never through `t`).
- n2: decide the translation length cap (Task 8 left it out, optional) together with the dialog's fixed columns: long translations are the real risk to a fixed-size layout.
### Task 17: Settings search, filters and palette entries

**Risk:** Medium. Search, filters and palette entries.

**Files:**
- Modify: `apps/desktop/src/ui/shell/SettingsDialog.tsx`; Create: `apps/desktop/src/ui/settings/search.ts`
- Modify: `apps/desktop/src/ui/commands/defaults.ts` (one palette entry per visible setting: "<title>" in category File, running `openSettings({ settingId })`)
- Test: `apps/desktop/test/unit/settings-search.test.ts`, `apps/desktop/test/integration/app-settings.test.ts` (extend)
- Modify: `docs/guide/settings.md`

**Interfaces:**
- Produces: `searchSettings(query: string, defs: readonly SettingDef[], state: { isChanged(id): boolean }): { ids: string[]; perSection: Record<string, number> }`. Matches English and current-locale titles, descriptions, keywords and ids, case-insensitive. Filters: `@changed`, `@ext:<owner>`, `@restart`. (`@agent` and `@unavailable` come with the MCP design and #17.)
- Behaviour: Ctrl+F in the dialog focuses search; results replace the pane in place; the section list stays and each section shows its match count as a badge; no match gives a one-line kit `EmptyState` inside the same pane.
- [ ] **Step 1: Write the failing tests**
  - Unit: "size" finds Interface size; "@changed" lists only changed ids; "@ext:acme" only `acme.*`; counts per section are right.
  - Integration: typing a query never moves the dialog, the section list or the search field (rects equal across keystrokes); the palette entry "Interface size" opens the dialog with that row focused.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS; full `npm run check`.
- [ ] **Step 5: Commit** `feat(settings): search, filters and a palette entry per setting`.

### Task 18: Safe-zone settings

**Risk:** Low. Safe-zone settings.

The drag-dock build remembers "Show optional areas" as `safeZonesShowOptional` in state (its Q4). It becomes a registered setting here, as that plan and #22's comment promise.

**Files:**
- Modify: `apps/desktop/src/shared/settings/core.ts` (a `preview` section on the App tab; `kinetic.preview.safeZones.showOptional`, user, boolean, default true, agent allowed; `kinetic.preview.safeZones.lastSet`, project-local, json `string | null`, default null)
- Modify: `apps/desktop/src/main/settings-migrate.ts` (a one-time state → setting step: a state `safeZonesShowOptional` moves to the user setting and leaves state; also for v1 files that still hold it)
- Modify: the Preview's safe-zone chooser and `apps/desktop/src/ui/store.ts` (drag-dock's files: read and write both through `useSetting` / `setValue`; the chosen set is remembered per project in `lastSet` and restored on open; a remembered set that no longer exists becomes none, as drag-dock's store does)
- Modify: `apps/desktop/src/shared/state-schema.ts` (drop `safeZonesShowOptional` once migrated; unknown-key preservation keeps an older value harmless)
- Test: `apps/desktop/test/unit/settings-migrate.test.ts` (extend), the drag-dock safe-zone integration test (extend)
- Modify: `docs/guide/settings.md`, `docs/guide/app-shell.md` (safe zones), regenerate `docs/generated/settings.md`

- [ ] **Step 1: Write the failing tests**
  - A state file with `safeZonesShowOptional: false` → the user setting is false after load, state no longer has it, and a second load changes nothing; the v1 fixture ends the same way.
  - Integration: toggling optional areas in the chooser changes the Settings row and back; relaunch keeps it; choose Reels in project A and nothing in project B, reopen each → each shows its own; `.kinetic/prefs.json` holds A's choice and `project.json` is untouched.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS; full `npm run check`.
- [ ] **Step 5: Commit** `feat(preview): safe-zone choices as registered settings`.

### Task 19: Strings sweep 1: shell, start screen, menus, commands and dialogs

**Owner (Task 11 re-review):** user-level items stay out of File; propose Settings… in the Kinetic menu on the menu look page.

**Risk:** Low. Strings sweep; Tasks 19 and 20 share ONE review gate, after Task 20.

**Precondition:** this branch contains `docs/guide/copy.md` (from main, or from the merge before Task 1). The exemplars are in this plan's appendix, all kept by the owner.

UI and copy task: load the design skills and ux-writing.

**Files:**
- Modify: `apps/desktop/src/ui/shell/*` (App, MenuBar, StartScreen, StatusBar, Toasts, CrashDialog, ReportViewer, FileDropOverlay, PlaybackStatus, Dock), `apps/desktop/src/ui/commands/*` (every command title), `apps/desktop/src/ui/commands/registry.ts` (`checked?: () => boolean` on a command, drawn by the menu bar and palette with Task 15's checked item; for E02), `apps/desktop/src/ui/project.ts`, `apps/desktop/src/ui/command-errors.ts`, `apps/desktop/src/ui/diagnostics.ts`
- Exemplars applied here: E01, E02, E05, E06, E07, E15, E16, E17, E19, E20, E21, E22, E23, E24, E25, E26, E28, E29 (the Settings dialog's text already follows E23, E28 and E29 from Task 16; check it).
- Modify: `apps/desktop/src/shared/strings/en.ts` (the keys, each with slot and note); `apps/desktop/src/shared/strings/lint.ts` (rule data the guide adds or tunes: banned phrases, caps, proper nouns, verbs)
- Modify: `apps/desktop/test/unit/strings-literals.test.ts` (`ENFORCED` gains `shell/`, `commands/` and the files above; as built: their entries leave `NOT_YET_SWEPT`)
- Test: the existing unit and integration tests that assert visible text (update their expected words to the new copy; the assertion stays)
- Modify: `docs/guide/strings.md` (links to copy.md)

Rules for the sweep:
- Apply `docs/guide/copy.md`. Where an exemplar covers a string, use its **Final** text from the appendix **verbatim** (the owner kept all 30). "No hint", "No toast" and "No dialog" mean the text goes: the picture or Output carries it.
- Behaviour changes the exemplars imply are part of the sweep, each with a test: E02 a checked "Full Screen" item replaces "Toggle full screen"; E22 the reload toast goes and Output gets the ICU line; E24 the Save Layout Preset dialog shows Replace and its hint only when the name matches a saved preset (the hint's slot is reserved, so nothing shifts); E26 "Dropping frames" becomes a warning badge whose tooltip and accessible name carry the words.
- Strings not covered by an exemplar follow the guide's case, slot, ellipsis, unit and "unsaid" rules; the lint enforces the mechanical part, and the reviewer checks the rest (product name only where it is the subject, no toast for a visible change, no confirmation for undoable actions).
- Every key gets a translator note (where it shows, what the placeholders are).
- Joined text becomes one key with placeholders or a plural; numbers and names are placeholders.
- [ ] **Step 1:** Extend `ENFORCED` (as built: delete these areas' `NOT_YET_SWEPT` entries) → the guard FAILS, listing every literal in these areas.
  - **As built, by hand (the guard can't see these):** `titleFor` in `apps/desktop/src/ui/project.ts` is seen only through its " · " glue: the window title and its `"Kinetic"` fallback must still move; the reload toast in `reloadToast` (project.ts) as a whole; the menu names: `CommandCategory` and `CATEGORY_ORDER` in `commands/registry.ts`, drawn by `shell/MenuBar.tsx` (the `category:` uses are counted, the union is not); `INTERNAL_ERROR` in `command-errors.ts`; any thrown `Error` message shown in a toast.
  - **From Task 12:** add an app-level palette category (e.g. "Settings") for `app.settings`, `app.settings.export` and `app.settings.import`, which are `File` until then (owner: keep user-level items apart from project ones).
- [ ] **Step 2:** Move each to a key; reword per the guide and exemplars; delete text the exemplars drop.
- [ ] **Step 3:** The guard, the usage check and the lint pass with no new opt-outs (an opt-out needs a reason the reviewer accepts, e.g. a brand name in a picture).
- [ ] **Step 4:** Full `npm run check`. Publish an owner review page (artifact) listing every changed string: old → new, its slot and where it shows.
- [ ] **Step 5: Commit** `refactor(strings): shell, menus and dialogs read their text from the strings file`.

### Task 20: Strings sweep 2: panels, layout, preview, extensions and the kit; full enforcement

**Risk:** Low. Strings sweep; Tasks 19 and 20 share ONE review gate (this task ends it).

**Files:**
- Exemplars applied here: E03, E04, E08, E09 (drag-dock moved the dock tab's close label to `layout/DockTabContent.tsx`; apply it there), E10, E11, E12, E13, E14, E18 (main/editor.ts, through keys), E27, E30.
- Modify: `apps/desktop/src/ui/panels/**`, `apps/desktop/src/ui/layout/**` (drag-dock's tab content and menus included), `apps/desktop/src/ui/preview/**`, `apps/desktop/src/ui/safe-zones/**`, `apps/desktop/src/ui/checks/**`, `apps/desktop/src/ui/output/**`, `apps/desktop/src/ui/extensions/**`, the kit's own words
- Modify: main-process messages that reach the UI as toasts, notices or dialogs (settings notices, project errors, save failures): main sends `{ key, values }` and the UI formats it (owner decision 3: translate only what appears in the app window); CLI output, Output log lines and copied crash reports stay English
- Modify: `apps/desktop/src/ui/look/kit/text.ts` (**delete `LegacyText`**)
- Modify: `apps/desktop/test/unit/strings-literals.test.ts` (`ENFORCED` is removed: the guard covers all of `src/ui`; as built: `NOT_YET_SWEPT` is removed)
- Modify: `docs/guide/strings.md`, `docs/guide/look.md`

- [ ] **Step 1:** Remove `ENFORCED` (as built: `NOT_YET_SWEPT`) and delete `LegacyText` → the guard and `npm run typecheck` FAIL, listing what is left.
  - **As built, by hand:** the guard's Known limits (strings.md): constants and return values passed on by name, text in types, word arrays as children, thrown `Error` messages, text built in variables, `index.html`. From this task, main sends keys: add `src/main` (and any worker that sends keys) to the usage check's sources.
  - **From Task 15 (kit joins the type check can't see):** `Menu.tsx` joins an item's hint and badge words (`words.join(" ")` for `aria-description`, `join("\n")` for the tooltip, opted out as caller words); `Notice.tsx` shows an error's `what` and `fix` with a space between; `IconButton.tsx` builds "label: caption" (`${label}: ${caption}`) for its accessible name and cut tooltip. Each joins reviewed texts, but the order and the separator are English: decide per join (a message with placeholders, or keep with a reason) when `LegacyText` goes.
- [ ] **Step 2:** Move every remaining string; same rules as Task 19.
- [ ] **Step 3:** Guard, usage check, lint and typecheck pass. The opt-out list is printed in the PR description with each reason.
- [ ] **Step 4:** Full `npm run check`; `npm run kit:snapshots` (update only if the kit's words changed, and publish the report). Publish the second copy review page.
- [ ] **Step 5: Commit** `refactor(strings): all ui text from the strings file, enforced everywhere`.

### Task 21: Docs, owner review, issue sweep and the PR

**Risk:** Low. Docs, owner review and the PR.

**Files:**
- Modify: `docs/guide/settings.md`, `docs/guide/strings.md`, `docs/guide/look.md`, `docs/guide/app-shell.md`, `docs/README.md` (anything left, present tense); `docs/superpowers/specs/2026-12-01-settings-design.md` (status: built; anything that changed during the build)
- Create: the next handoff in `docs/superpowers/handoffs/` if this closes the release's work

- [ ] **Step 1:** `npm run docs:check` passes; `npm run docs:size` shows no hub over its size.
- [ ] **Step 2:** One owner review page (artifact, laptop first): the dialog at both sizes, the migration result for the v1 fixture (before and after files side by side), the strings file's size and the two copy review pages linked.
- [ ] **Step 3:** Issue sweep: close #21 and #22 through the PR; open `idea` issues, each with its dependency chain, for (a) agent access per category, after the MCP design and before the MCP server; (b) the CLI and MCP setting tools, with (a); (c) the safe-zone library location setting, with #8; (d) customizable shortcuts on top of the registry; (e) M3's `updateSettings` making the Video rows editable. Comment on #8 and #23 where this build touched them.
- [ ] **Step 3b (from the Task 8 review, m2):** the packaged read path of language files (inside `app.asar`) is untested. When the first real `<code>.json` lands (or in this task's packaging pass), add it to the packaged smoke check: start the package with a profile set to that language and check one text.
- [ ] **Step 4:** Full `npm run check`, then commit `docs(settings): guides for the settings registry and strings file`, push, and open the PR (`Closes #21`, `Closes #22`). The whole-branch review runs next.

---

## Owner decisions (2026-12-02, all as recommended)

1. **No `schemaVersion` bump for `prefs`.** Older readers keep the optional member untouched. ADR 0009 records the exception and its reason, and CLAUDE.md's "Format change" recipe gets a one-line note pointing at the ADR (Tasks 4 and 9).
2. **Video rows in the Project tab stay read-only until M3**, which brings `updateSettings` (Task 16).
3. **Translate only what appears in the app window**, including messages main sends to the UI, which go as keys. The CLI, Output log lines and copied crash reports stay English (Task 20).

## Appendix: Exemplars (owner kept all 30 as proposed, 2026-12-02)

From the review page "Kinetic copy: review the examples" (artifact) for `docs/guide/copy.md`. **Final** is the text to ship, verbatim, as ICU in the strings file. Paths are where the string lived when the guide was written; drag-dock may have moved some (E09).

| # | Slot | Where | Final |
|---|---|---|---|
| E01 | menu | File menu and palette, `commands/project.ts` | `Open Project…` |
| E02 | menu | View menu, `commands/defaults.ts` | `Full Screen` (checked when on; replaces "Toggle full screen") |
| E03 | menu | Preview transport, J key, `panels/preview/commands.ts` | `Play Reverse` |
| E04 | menu | Preview transport, `panels/preview/commands.ts` | `Stop and Return` |
| E05 | button | Crash dialog `shell/CrashDialog.tsx`, also the internal-error toast action | `Show Diagnostics Folder` |
| E06 | button | Crash dialog, `shell/CrashDialog.tsx` | `Reopen {project}` |
| E07 | tooltip | Status bar size item, `shell/PlaybackStatus.tsx` | `Frame size and aspect ratio` |
| E08 | aria | Toast close button, `look/kit/Toast.tsx` | `Close` |
| E09 | aria | Dock tab close button (was `layout/dockview-adapter.ts`) | `Close {panel}` |
| E10 | aria | Playhead value, `panels/preview/Transport.tsx` | `Frame {frame, number}, {time}` |
| E11 | emptyTitle / emptyHint | Preview with no project, `panels/preview/PreviewPanel.tsx` | `No project open` / `Open a project folder, or drop one here.` |
| E12 | emptyTitle | Output panel, `output/OutputPanel.tsx` | `No output yet` (no hint) |
| E13 | emptyTitle / emptyHint | Live Checks all clear, `panels/Checks.tsx` | `All checks pass` / `Checks project.json and every component.` |
| E14 | emptyTitle | Timeline and Inspector placeholders, `panels/Placeholder.tsx` | `Arrives in milestone 3` (no hint) |
| E15 | emptyTitle | Start screen, no recent projects, `shell/StartScreen.tsx` | `No recent projects` |
| E16 | errorWhat / errorFix | Opening a folder without project.json (start screen) | `Couldn't open {folder}.` / `Pick a folder with a project.json file.` |
| E17 | errorWhat / errorFix | Loading project.json, `store.ts` | `Project settings are invalid.` / `Set fps and durationFrames in project.json.` |
| E18 | errorWhat / errorFix | Open in editor, `main/editor.ts` | `Couldn't start the editor ({command}).` / `Check Editor Command in Settings.` |
| E19 | errorWhat / errorFix (+ button E05) | Any failed command, `command-errors.ts` | `Internal error.` / `Details are in Output.` with action `Show Diagnostics Folder` |
| E20 | errorWhat / errorFix | Dropping a file on the window, `shell/FileDropOverlay.tsx` | `That's a file.` / `Drop the project folder instead.` (kept as is) |
| E21 | toast | After saving a layout preset, `shell/Dock.tsx` | `Layout “{name}” saved` |
| E22 | console | After a file changes on disk, `project.ts` | No toast. Output line: `{count, plural, one {# component rebuilt} other {# components rebuilt}}` |
| E23 | errorWhat / errorFix (error toast) | Interface size not saved, Settings | `Couldn't save Interface Size.` / `It resets when Kinetic restarts.` |
| E24 | button / description | Save Layout Preset over an existing name, `shell/Dock.tsx` | Only when the name matches: button `Replace`, hint `Replaces the saved “{name}” layout.` |
| E25 | — | Close Project, `commands/project.ts` | No dialog (kept: nothing is lost on close) |
| E26 | status | Status bar, `shell/PlaybackStatus.tsx` | Warning badge; tooltip and accessible name `Dropping frames` |
| E27 | status | Check count, `extensions/check-count/CheckCount.tsx` | `{errors, plural, one {# error} other {# errors}}, {warnings, plural, one {# warning} other {# warnings}}` |
| E28 | description | Settings, Interface Size slider | No hint |
| E29 | description | Settings, Editor Command | `Kinetic fills in '{file}' and '{line}'.` |
| E30 | description | Go to Frame dialog, `panels/preview/GoToFrame.tsx` | `Frames {first}–{last} ({duration} at {fps} fps)` (shows as "Frames 0–239 (10:00 at 24 fps)") |
