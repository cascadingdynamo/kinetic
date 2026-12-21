# Writing components

How to write one is in [generated/guides.md](../generated/guides.md#guidecomponents), the text agents get from `learn` as `guide:components`: the file, the props, `draw`, `time`, the helpers, `bounds`, imports and what makes a frame differ from one time to the next. Change it in `apps/desktop/src/main/mcp/topics.ts`; the words of the `time` fields, the `h` helpers and the transform values sit beside their types in `packages/engine/src`. Tests build and draw its example. This page has only what that text leaves out, for people who work on Kinetic. Built-in props are listed in [generated/components.md](../generated/components.md).

## More about draw()
- An impure call throws, is reported as an `impure-call` clip error even if the component catches it, and the clip draws a red placeholder. `props` is a frozen copy; mutating it throws. A missing asset draws a placeholder (no fallback font). So does an empty id: a component that can draw without the asset checks for `""` first.
- The "make it a prop" suggestion ([app shell](app-shell.md#check-sources)) is one line per file. It counts the fixed values someone would plausibly change (a duration, a speed, a count, a main size, an assigned color, drawn text), in `draw` and in helpers alike, and not the numbers that only place a detail. To keep one on purpose, name it in a constant at the file's top level. A file's suggestion can also be muted, with a reason (Live Checks' mute button, or `muteCheck` with `file`).
- Unbalanced `ctx.save()` calls are unwound after the clip, but balance them yourself.
- A clip with modifiers (Shadow, Blur...) is drawn on its own transparent layer first, so `ctx.globalCompositeOperation` inside `draw` mixes only with what the same clip drew, not with the clips below; the finished clip then lands on the frame normally. Without modifiers it mixes with the frame as usual.

The sandbox only catches accidental impurity. It cannot catch references stashed at module top level before drawing or Intl date formatting of the current time. The worker limits access to Node and the network, and a watchdog stops a frozen draw. It still shares a process with the page that started it.

If that process dies during an identified draw, Kinetic reports a `crashed` clip error. All clips of that component in the project get placeholders and export stops. Change the component code or use the retry action in Live Checks. Editing the clip's props alone leaves it disabled. See [renderer crash recovery](rendering.md#crashes).

WebGL is allowed as an experiment (owner, #496): what agents are told about its hardware and its pixels is in [`guide:limits`](../generated/guides.md#guidelimits).

## More about time
Clip time is the time of the clip's content, not of where the clip sits ([project-format.md](project-format.md)).
- Splitting a clip and trimming its start keep clip time: the second half of a split carries on from where the first ended (same `clipDuration` and `progress`, both halves store the clip's content length, so trimming either half's end later changes neither), and a start trim skips content instead of moving it (a start trim earlier than the content's first frame moves the animation's start with the edge). A trim at the end shortens `clipDuration` of a clip that was never split, so an exit timed from the end follows the new end.
- `random(n)` is seeded by the clip's `seed` (default its id), which the second half of a split copies, so a shake or a scatter is the same in both halves. Two clips with the same seed draw the same random numbers.

## More about bounds()
Every built-in has one; without it the Preview's handles are a small gizmo at the anchor. `env.measureText` also takes `letterSpacing`, `textAlign` and `textBaseline`. Keep it in step with `draw`'s layout; the same purity rules apply, and a bounds that throws or returns a non-finite box counts as none. For text, take the height from the font (`fontBoundingBoxAscent` and `fontBoundingBoxDescent`, or the size and line height), not the ink, so the box does not jump while the text is typed; `actualBoundingBox*` widths can reach a few pixels past the ink on curved letters. `examples/hello-short/components/TitleSlam.ts` is a worked example.

## Prop words
A unit outside the list, a unit on a prop that is not a number, or an empty word makes the component a `component-build` error; what the words say is up to you. A number without the unit `frames` is left as it is when the frame rate changes, since Kinetic can't know it counts frames (#269). Built-ins must have all three words; details in [ax.md](ax.md#prop-and-modifier-words).

## What the Inspector shows
The Inspector never reads a clip's component itself: the engine's `clipContentSections(clip, { components })` answers with the clip's content as data (ADR 0015), one section titled by the component with a field per prop in the order `props` declares them (`path` `["props", name]`, `def` its `PropDef`). An object or a list is one field; its fields and its item are in the def. `clipModifierSections(clip, modifiers)` gives one section per modifier the same way (`["modifiers", id, "props", name]`); a repeated modifier id gives one section, the first, as an edit by id finds it. A component or modifier no registry knows has a section with `known: false` and no fields.

## Entries and imports
A project component named like a built-in (`Rect`, `Text`...) hides the built-in inside that project: the render draws it, and edits, checks, the Inspector, History and agents use its props (#254). Live Checks warns of it ("Hides a built-in", `shadows-builtin`). Rename the component and its clips' references to use both. While the components don't build, or when its props can't be described, the name still means the built-in for edits.

Only top-level TypeScript files in the components folder are entries. Declarations, TSX files and modules in subfolders are excluded. If two valid entries export the same component name, the last in sorted filename order wins and Live Checks reports the collision. Code, Edit and Live Checks open that entry, even when another definition failed. Entry files remain available even when a prop is too deeply nested to describe. An incomplete build still blocks operations that need a project component's props.
- `"kinetic"` is provided by the renderer, not installed.
- A component whose definition is rejected (bad name, malformed prop such as `p.text` for `p.text()`) is a `component-build` error naming its file, component and prop. Only that component is left out: its clips draw placeholders, the others render.
- Bare npm imports resolve only from the project's own `node_modules`, never from the app's. Blocked: `node:*`, every Node built-in and `electron`. A blocked or unresolvable import is a `component-build` problem with file, line and column.
- The bundler reads nothing outside the project folder ([ADR 0019](../decisions/0019-bundler-project-boundary.md)): links, workspace packages, pnpm's `.pnpm` folder and the project's own `tsconfig.json` (or jsconfig) work while they stay inside it. Settings and packages only in a folder above the project (a monorepo's root `node_modules` or `tsconfig.json`) count for nothing: install the package in the project's `node_modules` and keep the settings in the project. A `sideEffects` in a `package.json` counts, the project's own too: with `"sideEffects": false` an import only for its effect (`import "./setup.ts"`) is left out. Yarn Plug’n’Play files are unsupported. A project on a network share or a mapped drive works the same, held to its own folder.
- Use relative imports for shared files, or `paths` in the project's own `tsconfig.json`.
- Asset paths in the project file are relative to the project folder and must stay inside it.
