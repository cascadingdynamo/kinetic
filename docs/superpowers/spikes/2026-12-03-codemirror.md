# CodeMirror 6 spike: can it be the Code panel? (M3 Task 13)

Date: 2026-12-03. Machine: Arch-based Linux (Steam Deck), Electron 45 app window driven by the integration harness (off-screen window, real key and mouse events through `sendInputEvent`). Branch `spike/m3-codemirror` (never merged; only this report lands, through the Task 25 PR).
Spike code: `spikes/codemirror/entry.ts` (the editor, theme, extensions), `apps/desktop/test/integration/app-cm-spike.test.ts` (every measurement below), a two-line hook in `apps/desktop/src/ui/index.html` and `src/main/ui-window.ts` that loads the bundle as a second same-origin script. Raw numbers: re-run the test to regenerate.

## Verdict

**Go.** CodeMirror 6 meets every §10 requirement. Four things need real work in Task 25 and are not optional; each has a tested fix below:

1. A Chromium quirk: native Undo reaches the editor even when focus is elsewhere (guard needed, tested).
2. The gutters shift content (line numbers at 10/100/1000 lines, an error gutter on its first error) and the search panel shrinks the viewport; each has a CSS or config fix, tested.
3. Gutter markers and line numbers are `aria-hidden`, so errors at the line must also reach assistive tech another way (Live Checks already lists them).
4. Search panel strings are English-only unless fed through `EditorState.phrases`.

## Packages (exact, pinned in `spikes/codemirror/package.json`)

| Package | Version |
|---|---|
| `@codemirror/state` | 6.7.6 |
| `@codemirror/view` | 6.44.2 |
| `@codemirror/commands` | 6.11.2 |
| `@codemirror/lang-javascript` (TypeScript via `{typescript: true}`) | 6.2.5 |
| `@codemirror/search` | 6.7.3 |
| `@codemirror/language` (highlight style, folding, brackets) | 6.13.1 |
| `@lezer/highlight` | 1.2.5 |

Transitive and pulled in by `lang-javascript` or `commands`: `@codemirror/autocomplete` 6.20.4, `@codemirror/lint` 6.9.8, `@lezer/javascript` 1.5.7, `@lezer/lr` 1.4.13, `@lezer/common` 1.5.7. 17 packages in all, no vulnerabilities reported by `npm install`. Licence MIT. No native code, no network.

## Measurements

### Bundle size

esbuild, minified, `chrome140`, as a separate script next to `ui.js`:

| Bundle | Minified | gzip -9 |
|---|---|---|
| state + view (bare editor) | 204 KB | 66 KB |
| + commands (history, keymap) | 272 KB | 89 KB |
| + search | 298 KB | 97 KB |
| + lang-javascript (TS) | 419 KB | 142 KB |
| **Spike as built** (all of the above + theme, folding, bracket matching, multi-cursor, error gutter) | **451 KB** | **151 KB** |

For scale: today's `ui.js` is 12.0 MB unminified (sourcemap inline; the app does not minify, see `build.mjs`), 2.57 MB gzipped. The editor adds about 6 % to the gzipped page script. Unminified, as the app builds, expect about 900 KB raw. Not code-split in the spike; the Code panel could load it lazily (`import()`), which the CSP allows (same-origin script).

### Time to first paint, 500-line TypeScript file

(The example project's component files, repeated to 500 lines; 7 mounts each, destroy and recreate.)

- Synchronous `new EditorView` (parse of the viewport and DOM): first mount 59 to 70 ms (cold: JIT and style injection), then 8 to 14 ms.
- Mount to second animation frame: first 56 to 89 ms, then 31 to 34 ms, which is two frames at 60 Hz, so the editor is not the limit after the first mount.
- 5000 lines: the same, 7 to 10 ms synchronous. CodeMirror renders only the viewport (36 `.cm-line` elements for a 500-line file).
- JS heap after mount: about 34 MB for the whole page (editor share not separated).

Verdict: well under the 100 ms "instant" threshold apart from a one-off first mount of about 60 ms; fine.

### CSP, unchanged

The UI window's CSP (`UI_CSP` in `apps/desktop/src/host/csp.ts`) is `default-src 'none'; script-src 'self' blob: 'wasm-unsafe-eval'; ...; style-src 'self' 'unsafe-inline'`. Mounted, themed, searched, folded: **zero** `securitypolicyviolation` events and no page errors. CodeMirror injects one `<style>` element (9.5 KB) into `<head>`; that is allowed only because `style-src` already has `'unsafe-inline'` (it exists for React style props). If `'unsafe-inline'` is ever dropped, CodeMirror takes a nonce (`EditorView.cspNonce.of(...)`), so it would not block that move. No `eval`, no workers, no network.

### Theme from our tokens

Done with `EditorView.theme` and a `HighlightStyle`, using only `var(--k-*)` (no hex): background `--k-panel`, text `--k-text`, font `--k-font-mono` at `--k-text-md`, selection `--k-accent-fill`, active line `--k-hover`, gutters `--k-faint` on `--k-panel`, focus `--k-focus`, search panel `--k-raised`, fields and buttons from `--k-panel-2`, `--k-line`, `--k-radius-sm`, errors `--k-bad` and `--k-bad-fill`. Search matches use the slot fill and line tokens. No side stripes, no gradients.

Gap: the tokens have no syntax colours. The spike derives them from existing tokens (keyword `--k-accent`, string `--k-ok`, number and boolean `--k-warn`, comment `--k-faint` italic, operators `--k-dim`, types and functions as `color-mix` of `--k-warn` or `--k-ok` with `--k-text`). Measured contrast on `--k-panel`, all AA (4.5:1) or better: comments 5.0, gutter numbers 5.0, keyword 6.2, operators 6.5, string 8.8, derived function/type colours 11.6 to 11.7, text 14.5. Task 25 should decide whether to add a small named set (`--k-syntax-*`) to `tokens.css` or keep the derivation in one file; a design call, not a technical limit. Highlighting with these colours is a hierarchy of hue only, so also fine for colour-blind users since identifiers keep the text colour.

### Ctrl+Z inside the editor versus the app's Ctrl+Z (the §10 focus model)

Measured with real key events:

- **Inside** (editor focused): typing "hello", Ctrl+Z reverts the document, Ctrl+Shift+Z redoes it. The keydown arrives with `defaultPrevented: true` (CodeMirror handled it), so the app's handler, which also returns early on `defaultPrevented` and on `isTextEntry(e.target)` (true for `contenteditable`, see `ui/commands/registry.ts`), never runs. **Works as §10 says.** Undo is fine-grained (the history groups typing by pause, like a text field).
- **Outside, naive:** with focus on `<body>`, on a button after Tab, or after a mouse click elsewhere, Ctrl+Z **still undid the editor's typing**. Cause (traced with a capture listener): Chromium runs its native Undo on the last-edited `contenteditable` regardless of focus, firing `beforeinput` with `inputType: "historyUndo"` at `.cm-content`, and `@codemirror/commands`' `history()` answers it. The app's handler does not stop it when the shared history is empty (`app.undo` has `when: canUndo`, so it never matches and never calls `preventDefault`). When the shared history has an entry the app's handler does `preventDefault()` on the keydown and the native undo is cancelled, so the bug shows only with empty shared history, which makes it intermittent and nasty. Clearing the selection did not help.
- **The fix, tested:** one handler at highest precedence that cancels history input events while the editor is not focused:
  `Prec.highest(EditorView.domEventHandlers({ beforeinput(e, v) { if ((e.inputType === "historyUndo" || e.inputType === "historyRedo") && !v.hasFocus) { e.preventDefault(); return true; } return false; } }))`.
  With it, the document stayed unchanged in the blur and Tab-to-button cases. It must be `Prec.highest`, because `history()` registers the same event earlier. Task 25 should also test that the same quirk does not hit the app's other text fields (kit inputs); they are `<input>`, which have their own undo stack and the same class of problem may exist. Out of this spike's scope, flagged.
- **Space:** in the editor Space types a space and does not play; in the find field it types too (`isTextEntry` covers both). Matches the Space key rule.

### External text replacement keeping the cursor

`view.dispatch({ changes })`; the selection maps through the changes. Results with the cursor in line 3:

| Outside change | Cursor |
|---|---|
| One minimal change (common prefix and suffix trimmed) before the cursor | moves with its text (+9 for +9 characters), focus kept |
| Minimal change after the cursor | unchanged |
| Minimal change touching the cursor's own word | snaps to the start of the replaced span |
| **Whole-document replacement** (`from: 0, to: length`) | **jumps to 0** |

So the Code panel must apply an outside edit as a minimal diff (the `minimalChange` function in the spike is 8 lines; a proper diff by line is better for several scattered edits and is the §10 "different lines both kept" case). Multiple cursors map the same way. With `Transaction.addToHistory.of(false)` (and `Transaction.remote.of(true)`) an outside edit is not in the editor's own undo stack: the user types "ZZ", an outside edit lands on line 1, Ctrl+Z removes only "ZZ" and keeps the outside edit, cursor correct. With `addToHistory: true` the outside edit can be undone by the editor's own Ctrl+Z, which is not what §10 wants (outside edits belong to the shared history). Use `false`.

### Multi-cursor and keys (real events)

- Ctrl+D (select next occurrence) twice on a word gives 3 cursors; typing replaces all three.
- Ctrl+Alt+Down adds a cursor below (2 ranges). On GNOME and some KDE setups Ctrl+Alt+Arrows switch workspaces; Steam Deck desktop (KDE) and Windows are fine. Keep Ctrl+D as the documented route.
- Ctrl+click adds a cursor (2 ranges); **Alt+click does not** (1 range), which is good since window managers on Linux take Alt+drag.
- Rectangular selection (`rectangularSelection()` with Alt-drag) is enabled, same Alt caveat; not exercised.
- Search: Ctrl+F opens the panel with focus in the find field, typing and Space type into it, Esc closes it and returns focus to the editor.

### Tab and keyboard traps

With `indentWithTab` Tab indents and keeps focus (a keyboard trap by default). Escape followed by Tab (my one-line `{ key: "Escape", run: temporarilySetTabFocusMode }` binding) and Ctrl+M then Tab (built into `defaultKeymap`) both left the editor (focus moved on). That is the pattern the CodeMirror docs and WCAG 2.1.2 ask for. Recommendation: ship `indentWithTab`, Esc-then-Tab, and say so in the Code panel's keyboard help. Note that Esc is also used to simplify multi-cursor selections and to close search; in the spike Esc still closed the search panel (panel keymap is scoped to the panel), but the binding order should be tested again in Task 25 with multiple cursors.

### No content shifts (the owner's first rule)

| Case | Default CodeMirror | With the fix |
|---|---|---|
| Line-number gutter at 9 / 10 / 99 / 100 / 999 / 1000 lines | 30.8, 34.4, 34.4, 42.2, 42.2, 50.0 px: **text shifts by 3.6 to 7.8 px each time a digit is added** | 69.4 px at every count: `.cm-lineNumbers .cm-gutterElement { min-width: 6ch }` |
| A custom gutter (the spike's error gutter) when the first error appears | 0 to 11.8 px: **content shifts 11.8 px** | constant 11.8 px: `gutter({ initialSpacer })` |
| Search panel opens (default is a bottom panel in flow) | text stays put, but the editor viewport shrinks 52 px | none: `.cm-panels-bottom { position: absolute; bottom: 0; left: 0; right: 0 }` overlays the lowest lines instead (scroll position stays; the covered line can be scrolled out from under it) |
| Scrollbar | n/a | `.cm-scroller { scrollbar-gutter: stable }` |

All four are CSS or config, no CodeMirror patching. Task 25 needs a test like the spike's.

### Screen reader names: what CodeMirror exposes (from the DOM; no real screen reader was run)

- `.cm-content` is a single `contenteditable="true"` with `role="textbox"` and `aria-multiline="true"`. The panel must add `aria-label` (spike: `"Component code"`, via `EditorView.contentAttributes`; Task 25 should use a localised name with the file's name in it, e.g. the file name as the label). Also set `aria-readonly` when read-only (`EditorState.readOnly`; CodeMirror sets it itself when `EditorView.editable.of(false)`; verify).
- Spellcheck, autocorrect, autocapitalize and writing suggestions are already switched off by CodeMirror.
- Lines are plain `div.cm-line`s, no per-line roles. Only the viewport is in the DOM (36 of 500 lines), which is what makes it fast; it also means a screen reader's "read all" or virtual cursor sees only the rendered window, and in-editor navigation (arrows, Ctrl+Home, Page Down) works by the caret moving and the DOM updating. CodeMirror documents this as its accessibility model.
- Line-number and fold gutters are `aria-hidden="true"` (`.cm-gutters`). Line numbers are therefore not read, and the **fold toggles and my error marker (`role="img"`, `aria-label`) are not reachable by assistive tech**. Folding stays available from the keyboard (`foldKeymap`: Ctrl+Shift+[ and ]). Errors must reach screen-reader users some other way: they are already planned in Live Checks (§10), so each Live Checks row needs a "go to line" that moves the editor caret and focus there; and `@codemirror/lint`'s diagnostics (6.9.8, already installed as a dependency) provide a panel and tooltip if wanted.
- A polite live region `.cm-announced` exists for the editor's own announcements (search results: "current match ... on line N", "replaced N matches"). Good; it needs no work.
- The search panel (spike's DOM dump): `input[aria-label=Find]` and `input[aria-label=Replace]` with placeholders, buttons with text (`next`, `previous`, `all`, `replace`, `replace all`), checkboxes wrapped in `<label>` (`match case`, `regexp`, `by word`), a close button with `aria-label="close"` (visible text `×`). Nothing unlabeled. The panel is a plain `div.cm-search`, not a `role="search"` or `dialog` landmark; fine. It is English unless localised (below). The checkboxes and buttons are real controls, so the Space key rule gives them Space only when keyboard-focused.
- Colour contrast of text and gutter numbers: all at least 5:1 (above). Focus: a focused editor shows our `--k-focus` ring (the spike's `&.cm-focused` outline). The caret and the selection need 3:1 against the panel: selection is `--k-accent-fill` (18 % accent), which is low-contrast against text only in the sense that the text keeps its colour; check against WCAG 1.4.11 with a real eye in Task 25.
- Target sizes: search panel buttons are CodeMirror's defaults restyled (small). WCAG 2.5.8 AA asks 24 px; set `min-height` in the theme.

**Still needs a human with a screen reader (NVDA on Windows, Orca on Ubuntu-based and Arch-based): ** (1) is the name announced when focus enters; (2) does reading by line and by word work and does the caret move announce the line; (3) are the `.cm-announced` messages spoken; (4) does Esc then Tab announce anything; (5) does multi-cursor typing give a sensible echo (known to be poor in every editor; document it). Do not call the panel "accessible" before that pass.

### i18n

Search panel texts and the fold gutter's titles ("Unfold line") are CodeMirror phrases. `EditorState.phrases.of({...})` replaces each by its English text, so they can go through `t()` (`docs/guide/strings.md`). Task 25 must supply the set (about 25 strings) or the panel mixes languages.

### Other §10 requirements

| §10 requirement | Result |
|---|---|
| TypeScript highlighting | Yes: `javascript({ typescript: true })`, Lezer parser, runs in the page (no worker). Syntax-only (no type check), which matches "esbuild errors at the line". |
| Search | Yes: `@codemirror/search` panel, Ctrl+F, Ctrl+G, Ctrl+D, replace, regexp, by word; matches highlighted with our tokens. |
| Multi-cursor | Yes (above). |
| Kit tokens | Yes (above); one gap: syntax colour tokens. |
| Errors at the line (gutter) | Yes: a custom gutter marker and a line class set by one `StateEffect` from outside (spike's `setErrors`), kept stable by `initialSpacer`. Not exposed to AT (above). Grace period (#15) is the app's concern: it only decides when to call `setErrors`. |
| Own fine-grained undo while focused | Yes. |
| Shared history while elsewhere | Yes, with the `beforeinput` guard. |
| Update in place, cursor kept | Yes, with minimal-diff changes and `addToHistory: false`. |
| Reload with no unsaved typing | Same mechanism. |
| Save after a pause and on blur | Not built: `EditorView.updateListener` gives `docChanged`, and a `blur` handler in `domEventHandlers`; standard, no risk. |
| Different-lines merge | Needs a line diff of base, theirs, ours before dispatching; CodeMirror only supplies the map-through-changes part (`ChangeSet.map`, composing). Out of this spike; `@codemirror/merge` exists if wanted but is not needed. |
| IME and composition | CodeMirror documents support. Not testable with the harness; needs a human check with an IME (Windows Japanese or Chinese). |

## Risks and recommendations for Task 25

1. Add the `beforeinput` guard and a regression test (empty shared history, focus on a button, Ctrl+Z, editor unchanged).
2. Ship the three no-shift settings and a test that measures gutter and content-left across 9, 10, 99, 100, 999, 1000 lines and error on/off.
3. Localise the search phrases; give the editor a real accessible name; add "go to line" from Live Checks.
4. Decide syntax tokens (`--k-syntax-*` or a derived set) once, in one file.
5. Apply outside edits as a minimal line diff with `addToHistory: false` and `remote: true`; never a whole-document dispatch.
6. Load the editor lazily on first panel open (one `import()`), so start-up pays nothing for it.
7. Human pass with NVDA and Orca (and an IME) before the Code panel is described as accessible; list it in the PR.
8. Don't enable `basicSetup` (autocomplete and its tooltips add surface; `@codemirror/autocomplete` is in the tree only as a dependency of `lang-javascript`; the spike did not enable it, so completion popups, which would need their own a11y check, are not part of these numbers).

## How to re-run

`cd spikes/codemirror && npm ci && node build.mjs` then `npm run test:integration -- apps/desktop/test/integration/app-cm-spike.test.ts` (copies `spikes/codemirror/dist/cm-min.js` to `apps/desktop/dist/cm.js`; `npm ci` there is the spike's own lockfile). Results are written to the scratchpad path in the test's `OUT` constant.
