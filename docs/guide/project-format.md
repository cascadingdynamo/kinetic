# project.json format

project.json holds a video's timing, settings and keyframes. Components (the drawing code) live elsewhere; the timeline, inspector and AI all edit this file. `@kinetic/project` is its gatekeeper: parse, validate, serialize.

## Shape (schemaVersion 1)
- `schemaVersion`: `1`. A newer number is rejected with `unsupported-version`.
- `settings`: `width`, `height`, `fps`, `durationFrames`, `background` (`#RRGGBB` or `#RRGGBBAA`).
- Any `width` and `height` work. The common ones have names: see [video formats](../generated/video-formats.md). An odd width or height gives an `odd-size` warning, because H.264 export needs even sizes.
- `assets`: `{ id, type: "image"|"font"|"audio", path }`, `path` relative to the project folder.
- `tracks`: `{ id, name, kind, clips }`. Visual clips: `{ id, component, from, duration, props, transform? }`. Audio clips: `{ id, asset, from, duration, volume? }` (volume 0 to 2, default 1).
- `from` and `duration` are whole frames; clips on one track must not overlap (touching is fine).
- `transform` keys: `x, y, scale, rotation, opacity, anchorX, anchorY`, each a number or `{ "keyframes": [...] }`.
- A keyframed value is `{ "keyframes": [{ "frame": 0, "value": 1, "easing": "linear" }] }`. Frames must strictly increase.
- `prefs` (optional): project settings by setting id, `{ "<owner>.<section>.<name>": value }` ([settings](settings.md)). `@kinetic/project` checks only that it is an object and keeps every key; the app's settings registry checks each value. A `prefs` that is not an object is an `invalid-prefs` warning: the project still opens, every project pref uses its default, and Kinetic refuses to write prefs (and never rewrites the block) until it is fixed. It is absent when there are none. Adding it needed no `schemaVersion` bump: it is optional and additive, and older readers keep it untouched (ADR 0009).

## Problems
Validation returns problems with a code, a `path` into the JSON, and a severity. Errors need fixing; warnings (`clip-out-of-range`, `unknown-prop`, `odd-size`, `invalid-prefs`) do not block. Unknown keys are kept in the file, never dropped.
- Leftover keys inside a prop value (an object prop or a list item) are an `unknown-prop` warning; rendering ignores just those keys and draws the rest of the value.
- An unknown key inside a keyframe (only `frame`, `value`, `easing`) or next to `keyframes` is an `invalid-prop` error, with a hint for a close match: `Unknown keyframe key "ease" (did you mean "easing"?)`. A typo there would otherwise silently drop the animation.
- `project` is `null` only for `json-syntax`, `schema` and `unsupported-version`.

## Edits: operations and the minimal JSON edit
Every change to the project is an operation (`packages/project/src/operations/`): a payload schema, `validate` (a reason, or null), `apply` (a new document; the one given is never changed) and `invert` (the call that undoes it). Built-in operations are listed in `packages/project/src/operations/registry.ts`; `registerOperation` adds one and refuses a type that is taken. `applyOperation(doc, call)` runs one on a parsed document and returns the new document and its inverse, or the reason it was refused. A change whose inverse would be refused on the new document is refused itself (hard rule 3: every change can be undone), for example changing a pref whose hand-written old value is `-0`, `1e400`, deeper than 100 levels or over 64 KiB (resetting it too). Such a refusal has `kind: "undo-impossible"`, and its reason names the pref and says to fix it in project.json. An object the file holds in another key order than the new value is rewritten in the new order.
- `setProjectPref { id, value? }` sets one pref, or removes it when `value` is left out; removing the last pref removes `prefs`. The id must be `<owner>.<section>.<name>`; the value must be plain JSON (`isPlainJson`), must not refer to itself, at most 64 KiB as UTF-8 JSON and at most 100 levels deep. The inverse sets the old value, or removes the pref if there was none.
- `applyOperationToText(text, call)` runs an operation on the file's text and rewrites only what changed: inside `prefs`, only the one pref's member, down to the keys of an object value that changed. Every other byte stays as the user wrote it: indent (spaces or tabs), line endings (LF or CRLF), key order, spacing, a BOM and the final newline. A new member copies the layout of the member written last in its object. An object with more than 8 changed keys (`MAX_EDITS_PER_OBJECT`, each edit rescans the file), or whose keys would move, is rewritten whole. The result must parse to exactly the operation's document, key order included, or nothing is returned but the reason; the check works at any nesting depth.
- It refuses text that is not valid JSON (comments included), not an object, or that has a key twice in an object the edit goes through. The reasons are plain English for the log; the app shows its own text.
- `setTopLevelMember(text, key, value)` is the same edit for one top-level member.
- The app writes these through `apps/desktop/src/main/project-write.ts` (read fresh, refused when the file has errors, atomic, read again just before the rename so an outside edit saved meanwhile is kept) and keeps Undo and Redo in `apps/desktop/src/ui/history.ts`; see [settings](settings.md#project-prefs-undo-and-redo).
- A pref that the edit rewrites is written as JSON prints it (`1.0` becomes `1`, a number beyond double precision loses digits); prefs it doesn't touch keep their text. The inverse operation restores the value, not the layout: an undone removal comes back as the last member, and a hand-written empty `"prefs": {}` is gone after a set and its inverse (it can't tell an empty `prefs` from none). The app's Undo avoids this while the file is unchanged since the write: it puts back the earlier bytes verbatim ([settings.md](settings.md), the history).

## Saved form
`serializeProject` writes a fixed key order (`prefs` last, its keys sorted), sorted `props` and `transform` keys, 2-space indent and a trailing newline, so diffs stay small and a load/save round trip is byte-identical.

## Syntax errors
A `json-syntax` problem carries a 1-based `line` and `column` found by scanning the text (not from the JSON engine's message). Columns count UTF-16 code units, so an emoji counts as 2. A leading BOM is ignored.
