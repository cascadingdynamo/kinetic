# Writing components

A component is a props schema plus a `draw(ctx, props, time, h)` function. Built-in props are listed in [generated/components.md](../generated/components.md).

## Rules for draw()
- Be pure and synchronous: the same props and `time` must give the same pixels. Do not return a Promise.
- Use `time.frame` and `time.random(seed)`; never `Math.random`, `Date`, `performance.now`, timers, `fetch`, `crypto.getRandomValues` or `crypto.randomUUID`. Calling one throws, is reported as an `impure-call` clip error even if you catch it, and the clip draws a red placeholder.
- `props` is a frozen copy; mutating it throws.
- Load assets only through `h.image(id)` and `h.font(id)`; a missing asset draws a placeholder (no fallback font). `h.font(id)` returns a CSS family name; use it quoted, e.g. `` ctx.font = `64px "${h.font("title")}"` ``.
- Unbalanced `ctx.save()` calls are unwound after the clip, but balance them yourself.
- A clip with modifiers (Shadow, Blur...) is drawn on its own transparent layer first, so `ctx.globalCompositeOperation` (multiply, screen, destination-out...) inside `draw` mixes only with what the same clip drew, not with the clips below; the finished clip then lands on the frame normally. Without modifiers it mixes with the frame as usual.

## time
`time` says where the clip is: `frame` (the project frame; keyframes use these), the clip's own `clipFrame`, `clipDuration` and `progress`, `fps`, `width`, `height` and `random(n)`. Every field is listed in [generated/components.md](../generated/components.md#the-time-argument).
- Clip time is the time of the clip's content, not of where the clip sits: `clipFrame = frame - from + offset` and `clipDuration` is the clip's `contentLength` (default `offset + duration`). A clip's `offset` is how many content frames it skips at its start (project format, [project-format.md](project-format.md)).
- Splitting a clip and trimming its start keep clip time: the second half of a split carries on from where the first ended (same `clipDuration` and `progress`, both halves store the clip's content length, so trimming either half's end later changes neither), and a start trim skips content instead of moving it (a start trim earlier than the content's first frame moves the animation's start with the edge). So time an intro and an exit from `clipFrame` and `clipDuration` (as `examples/hello-short/components/TitleSlam.ts` does) and they stay put through edits. A trim at the end shortens `clipDuration` of a clip that was never split, so an exit timed from the end follows the new end.
- `random(n)` is seeded by the clip's `seed` (default its id), which the second half of a split copies, so a shake or a scatter is the same in both halves. Two clips with the same seed draw the same random numbers.

## bounds()
Optional, and every built-in has one: `bounds(props, env)` returns the content box `{ x, y, width, height }` in the clip's own units, before its transform; the Preview draws its handles around it (without it they are a small gizmo at the anchor). `env` gives the frame size (`env.width`, `env.height`), `env.font(id)` and `env.measureText(text, { font, letterSpacing?, textAlign?, textBaseline? })`. Keep it in step with `draw`'s layout; the same purity rules apply, and a bounds that throws or returns a non-finite box counts as none. `examples/hello-short/components/TitleSlam.ts` is a worked example. `bounds` has no time argument: it describes the settled layout, not an intro or exit motion. For text, take the height from the font (`fontBoundingBoxAscent` and `fontBoundingBoxDescent`, or the size and line height), not the ink, so the box does not jump while the text is typed; `actualBoundingBox*` widths can reach a few pixels past the ink on curved letters.

The sandbox only catches accidental impurity. It cannot catch references stashed at module top level before drawing or Intl date formatting of the current time; the worker is the real isolation boundary (no Node, no network, a watchdog for frozen draws: see [rendering](rendering.md)).

## Prop words
Each `p.*()` takes optional words the Inspector and agents read: `title` (Title Case label), `description` (one sentence) and, for a number, `unit` from the fixed list (pixels, degrees, frames, fraction 0–1, ...): `p.number({ min: 0, default: 0, unit: "pixels", title: "Corner Radius", description: "How round the corners are; 0 keeps them square." })`. A unit outside the list, a unit on a prop that is not a number, or an empty word makes the component a `component-build` error; what the words say is up to you. Give a number that counts frames (a delay, an exit length, a start frame inside the clip) `unit: "frames"`: a frame rate change then rescales it with the clips, so its timing in seconds holds (#269). A number without that unit is left as it is, since Kinetic can't know it counts frames. Built-ins must have all three; details in [ax.md](ax.md#prop-and-modifier-words).

## What the Inspector shows
The Inspector never reads a clip's component itself: the engine's `clipContentSections(clip, { components })` answers with the clip's content as data (ADR 0015), one section titled by the component with a field per prop in the order `props` declares them (`path` `["props", name]`, `def` its `PropDef`). An object or a list is one field; its fields and its item are in the def. `clipModifierSections(clip, modifiers)` gives one section per modifier the same way (`["modifiers", id, "props", name]`); a repeated modifier id gives one section, the first, as an edit by id finds it. A component or modifier no registry knows has a section with `known: false` and no fields.

## Imports in component files
- Import the authoring API from `"kinetic"` (`defineComponent`, `p`, `ease`, `EASING_NAMES`); it is provided by the renderer, not installed.
- Each `components/*.ts` file must `export default` its component. Every prop must be a called `p.*()` definition (`p.text()`, not `p.text`); a component whose definition is rejected (bad name, malformed prop) is a `component-build` error naming its file, component and prop. Only that component is left out: its clips draw placeholders, the others render. Helpers go in the `lib` subfolder of the components folder (not loaded as components) and are imported with relative paths.
- Bare npm imports resolve only from the project's own `node_modules`, never from the app's.
- Blocked: `node:*`, every Node built-in (`fs`, `path`, ...) and `electron`. A blocked or unresolvable import is a `component-build` problem with file, line and column.
- Asset paths in the project file are relative to the project folder and must stay inside it.
