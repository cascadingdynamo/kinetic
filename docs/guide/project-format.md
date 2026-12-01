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

## Problems
Validation returns problems with a code, a `path` into the JSON, and a severity. Errors need fixing; warnings (`clip-out-of-range`, `unknown-prop`, `odd-size`) do not block. Unknown keys are kept in the file, never dropped.
- Leftover keys inside a prop value (an object prop or a list item) are an `unknown-prop` warning; rendering ignores just those keys and draws the rest of the value.
- An unknown key inside a keyframe (only `frame`, `value`, `easing`) or next to `keyframes` is an `invalid-prop` error, with a hint for a close match: `Unknown keyframe key "ease" (did you mean "easing"?)`. A typo there would otherwise silently drop the animation.
- `project` is `null` only for `json-syntax`, `schema` and `unsupported-version`.

## Saved form
`serializeProject` writes a fixed key order, sorted `props` and `transform` keys, 2-space indent and a trailing newline, so diffs stay small and a load/save round trip is byte-identical.

## Syntax errors
A `json-syntax` problem carries a 1-based `line` and `column` found by scanning the text (not from the JSON engine's message). Columns count UTF-16 code units, so an emoji counts as 2. A leading BOM is ignored.
