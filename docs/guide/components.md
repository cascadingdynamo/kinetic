# Writing components

A component is a props schema plus a `draw(ctx, props, time, h)` function. Built-in props are listed in [generated/components.md](../generated/components.md).

## Rules for draw()
- Be pure and synchronous: the same props and `time` must give the same pixels. Do not return a Promise.
- Use `time.frame` and `time.random(seed)`; never `Math.random`, `Date`, `performance.now`, timers, `fetch`, `crypto.getRandomValues` or `crypto.randomUUID`. Calling one throws, is reported as an `impure-call` clip error even if you catch it, and the clip draws a red placeholder.
- `props` is a frozen copy; mutating it throws.
- Load assets only through `h.image(id)` and `h.font(id)`; a missing asset draws a placeholder (no fallback font). `h.font(id)` returns a CSS family name; use it quoted, e.g. `` ctx.font = `64px "${h.font("title")}"` ``.
- Unbalanced `ctx.save()` calls are unwound after the clip, but balance them yourself.
- A clip with modifiers (Shadow, Blur...) is drawn on its own transparent layer first, so `ctx.globalCompositeOperation` (multiply, screen, destination-out...) inside `draw` mixes only with what the same clip drew, not with the clips below; the finished clip then lands on the frame normally. Without modifiers it mixes with the frame as usual.

## bounds()
Optional, and every built-in has one: `bounds(props, env)` returns the content box `{ x, y, width, height }` in the clip's own units, before its transform; the Preview draws its handles around it (without it they are a small gizmo at the anchor). `env` gives the frame size (`env.width`, `env.height`), `env.font(id)` and `env.measureText(text, { font, letterSpacing?, textAlign?, textBaseline? })`. Keep it in step with `draw`'s layout; the same purity rules apply, and a bounds that throws or returns a non-finite box counts as none. `examples/hello-short/components/TitleSlam.ts` is a worked example. `bounds` has no time argument: it describes the settled layout, not an intro or exit motion. For text, take the height from the font (`fontBoundingBoxAscent` and `fontBoundingBoxDescent`, or the size and line height), not the ink, so the box does not jump while the text is typed; `actualBoundingBox*` widths can reach a few pixels past the ink on curved letters.

The sandbox only catches accidental impurity. It cannot catch references stashed at module top level before drawing or Intl date formatting of the current time; the worker is the real isolation boundary (no Node, no network, a watchdog for frozen draws: see [rendering](rendering.md)).

## Imports in component files
- Import the authoring API from `"kinetic"` (`defineComponent`, `p`, `ease`, `EASING_NAMES`); it is provided by the renderer, not installed.
- Each `components/*.ts` file must `export default` its component. Every prop must be a called `p.*()` definition (`p.text()`, not `p.text`); a component whose definition is rejected (bad name, malformed prop) is a `component-build` error naming its file, component and prop. Only that component is left out: its clips draw placeholders, the others render. Helpers go in the `lib` subfolder of the components folder (not loaded as components) and are imported with relative paths.
- Bare npm imports resolve only from the project's own `node_modules`, never from the app's.
- Blocked: `node:*`, every Node built-in (`fs`, `path`, ...) and `electron`. A blocked or unresolvable import is a `component-build` problem with file, line and column.
- Asset paths in the project file are relative to the project folder and must stay inside it.
