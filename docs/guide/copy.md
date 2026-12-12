# Copy: how Kinetic words its UI

The words that remain after the picture has done its job (CLAUDE.md: "if you need text to explain it, it's usually bad UI"). The reference is professional creative apps (Photoshop, Premiere, DaVinci Resolve, Blender, Final Cut): adopt their conventions, never copy their text. Every string is written to be translated: English ships first, other languages are added later as files.

## Voice
Tight, plain, professional. Name the thing, state the fact, give the next step. No warmth added on top, no AI tone.
- Short words, present tense, active voice. "Couldn't open Intro", not "The project could not be opened at this time".
- Labels don't address the user. Sentences may say "you" when the sentence needs it, and rarely does. "No recent projects", not "Projects you open show up here".
- Concrete cause and effect: name the actual thing through a placeholder ("Claude changed Opacity of “Title” after you. Undoing yours also undoes Claude's.", "settings.json was damaged; reset to defaults, old file kept as settings.json.corrupt"). Never stand-ins such as "the same values", "this change", "those values", "their edits", "undoing it", "some settings", "elsewhere", "until you quit", and no hedges ("may", "might", "in case"): say what happens. A question names what it acts on ("Undo “Change Opacity” and Claude's “Change Opacity”?", not "Undo both changes?"). Names are names, never keys or ids: a prop by its title ("Offset Y", not "y"), a modifier by its type ("Shadow", not "s1"), a setting by its title. An agent that gave no name (`kinetic apply` without `--as`) is "an agent" / "the agent's", never the command's name.
- One term per thing, everywhere: a project is a folder, a panel is a panel, "Show" opens a folder in the file manager. Chosen terms: "see Output" for where reasons are, "missing" (not "gone"), "Keyframe" (not "Key"), "Type a …" for an empty field, "Agents" for the second undo track (changes by AI agents and saves by other programs: "Undo Agent Change").
- Apostrophes are straight (`'`), never curly.
- Contractions are fine ("Couldn't", "Don't Ask Again"). Never "please", never an apology.

## Case
Title Case names things; sentence case says things. This follows the desktop pro apps (Photoshop, Resolve, Blender and Final Cut all title-case their menus, panels, dialog titles and buttons).

| Title Case | Sentence case |
|---|---|
| menus, menu items, command names | tooltip descriptions, hints |
| panel names, dialog titles | empty states (title and hint) |
| buttons, field and checkbox labels | errors, toasts, confirmations |
| accessible names of controls | status and console text |

Title Case: capitalise every word except articles, short prepositions and "and/or/to" in the middle: "Save Layout Preset…", "Go to Frame…". Strings are stored already cased: code never changes case (no `text-transform`, no `toUpperCase`), so each language can follow its own rules.

## Slots
Each slot has one job and a size it cannot outgrow.

| Slot | Shape | Example |
|---|---|---|
| Menu item / command | Verb + object, or a state name with a check mark. 1 to 4 words. | "Close Project"; "Full Screen" (checked when on) |
| Button | Verb + object, or the verb alone when the object is obvious. Never "OK", "Yes" or "Submit". | "Reopen Intro"; "Save" in the Save Layout Preset dialog |
| Tooltip | The command name, then the shortcut. A description only when the name can't carry it, one sentence. A full sentence ends in a period; a fragment (a name, a state, a short phrase) has none. | "Play Reverse (J)"; "Open a project to change its settings."; "Set in project.json" |
| Accessible label | The visible name or the tooltip's name, word for word. States go in `aria-pressed` or `aria-checked`, not the label. | "Close Preview" |
| Empty state | Title: the state, 2 to 4 words. Hint: one line, the action. Often no hint at all. | "No project open" / "Open a project folder, or drop one here." |
| Error | {what, fix}: what failed, then what to do. Two short sentences. | "Couldn't open Intro." / "Pick a folder with a project.json file." |
| Toast | One line, a past-tense fragment, no final period. | "Layout “Review” saved" |
| Confirmation | Only for a dangerous or sweeping action (kit `confirm()`); a single undoable change gets Undo instead. Title asks with verb + object; buttons repeat the verb. | "Replace layout “Review”?" with "Replace" / "Cancel" |
| Status / console | Fragments, past tense for events, file names verbatim, no final period. Counts and states are badges; the words go in the tooltip. | "Opened Intro"; "project.json reloaded" |
| Badge caption | The state badge's own words (its group's tooltip and accessible name), shown at a fixed width: one `status` string for both, so they never differ. Sentence case, no period. | "Read only" |

## Ellipsis
A command that needs more input before it acts ends in one ellipsis character (…), never three dots: "Open Project…", "Go to Frame…", "Move Panel…". A command that just shows a window has none: "Settings", "Keyboard Shortcuts". The dialog's title is the command without the ellipsis: "Save Layout Preset…" opens "Save Layout Preset".

## Numbers and units
- Time is frames (hard rule 1). Say "Frame 120", "240 frames"; a timecode or a duration in seconds comes second, never instead. "Frames 0–239 (10:00 at 24 fps)".
- Numerals always, never words. "fps" lower case after a space: "24 fps". Units stay lower case in Title Case too (fps, px, ms, s, fr: the lint's `UNITS`). Sizes: "1920 × 1080 px" (the owner chose this form, 2026-12-05: px, then a comma and the ratio, "9:16 Vertical" in Title Case). Percent without a space in English: "100%"; the number formatter decides per language.
- Ranges use an en dash (–) with no spaces: "0–239".

## Placeholders and plurals
Strings are ICU messages: one key per whole message, values as placeholders, never built with `+`, templates or `join`.
- Plurals: `{count, plural, one {# error} other {# errors}}`. Never `count === 1 ? "" : "s"`.
- Placeholders are named for what they hold: `Couldn't open {project}.`, not `{0}`.
- A brace meant as text is quoted: `'{file}'`.
- A list of facts is one message per combination, or a list formatter, never words glued with " · ".
- Every key has a translator note saying where it appears and what each placeholder holds.

## Spelling
The built-in English is US English: "color", "center", "gray", "behavior", "organize", "canceled", also in translator notes. UK spellings go in the English (UK) language file (en-GB, in the strings locales folder), never in the built-in strings. The copy lint's `spelling` rule flags the UK spelling (list: `US_SPELLINGS` in `apps/desktop/src/shared/strings/lint.ts`; `UK_SPELLING_ALLOWED` lets a word through).

## Banned
The copy lint rejects these (#21), with the reason:
- `!` exclamation marks: the app doesn't shout or cheer.
- Em dashes (—): asides belong in a second sentence or nowhere.
- Emoji: icons come from the icon set, with words in the label.
- "Oops", "Something went wrong": say what failed.
- "Successfully": a past-tense verb already says it worked.
- "seamless", "powerful", "Unlock", "Let's": marketing, not UI.

- Vague speak (rule `vague`): "the same values", "this/that/these/those/their/the other" + change or edit, "these/those/their" + values, settings or items, "this/that" + value or setting in a toast, notice or question, "undoing it", "some settings", "elsewhere", "something", "may/might/could have", "in case", "won't be saved", "until you quit", "starts fresh", "full protection", "last good", "set aside", "better", "several": name the thing or the effect instead.
- Terms other than the chosen one (rule `terms`, see Voice).

Also avoid: "please", "simply", "just", "easily", "Are you sure?", "Click here", "Error:" as a prefix (the icon says it), and "will show here" promises.

## What goes unsaid
Pro apps stay quiet when the screen already shows the result. So does Kinetic.
- No toast for a change you can see: a layout applied, a panel shown, a project reloaded. A failure is still said.
- No confirmation for a small undoable change; Undo is its safety net. Ask only when something would be lost: an action that would discard what the user set or made, such as Reset All, Import Settings (only when it would replace a value the user set that differs from its default; a file that changes nothing asks nothing) or deleting. Reset All and Import have Undo as well. A question is never asked because an action is merely big.
- No tooltip that repeats a visible label, no hint that repeats the field name.
- No product name in messages ("Internal error", not "Kinetic hit an internal error"), except where it is the subject ("Kinetic quit unexpectedly").
- No welcome text, no feature tours, no "coming soon" inside a working panel.
- No explanation of a standard convention (J/K/L shuttle, Esc to close, drag to dock).

## Sources
Conventions, not text, from: [Apple HIG, Menus](https://developer.apple.com/design/human-interface-guidelines/menus) (title case, ellipsis when more input is needed); [Windows UX guidelines, Menus](https://learn.microsoft.com/en-us/windows/win32/uxguide/cmd-menus) (ellipsis rule and its exceptions); [Blender HIG, Writing Style](https://wiki.blender.org/wiki/Human_Interface_Guidelines/writing_style/) (title-cased labels, no "you", tooltip = name + imperative description); the DaVinci Resolve and Photoshop manuals (title-cased commands and buttons such as "Add to Render Queue", "Don't Save").
