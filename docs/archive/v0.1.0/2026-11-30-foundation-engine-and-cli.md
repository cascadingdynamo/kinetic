> Historical: shipped in v0.1.0. Current behaviour: see [docs/README.md](../../README.md).

# Foundation Part 1: Engine, Project Format and CLI — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn a project folder (`project.json` + `components/*.ts` + `assets/`) into a correct PNG frame or MP4 with no UI. Everything runs through a CLI an AI agent can use, built on the engine and project packages that the desktop app will use later.

**Architecture:** An npm-workspaces monorepo with three layers that depend downward only. `packages/engine` is pure TypeScript and handles keyframes, easing, prop schemas, the component contract, resolve and draw. `packages/project` is pure TypeScript and handles the project schema, validation, problems and stable serialization. `apps/desktop` is Electron and holds the CLI, the component bundler, and a hidden "render host" window that runs the engine in a Web Worker on an OffscreenCanvas and encodes with WebCodecs through Mediabunny. Pixel work happens only in Chromium (Electron), so the later in-app preview uses the exact same render path.

**Tech Stack:** Node 26 (nvm), TypeScript 7.0, Electron 45, Vitest 5, Zod 4, esbuild 0.28, Mediabunny 1.66, Biome 2.6 (lint+format), dependency-cruiser 18 (architecture rules), pngjs 7 + pixelmatch 8 (golden tests).

**Spec:** `docs/superpowers/specs/2026-11-30-video-app-foundation-design.md` (implements §7.1–7.3, the CLI half of §7.5, and §8 for these parts; milestone 0 export spike + milestone 1).

**Later plans (not this one):** M2 app shell + docking spike, M3 edit operations/history/timeline/inspector, M4 assets+audio+export UI, M5 packaging, M6 MCP + AI panel.

## Global Constraints

- Node via nvm: every shell step starts with `source ~/.nvm/nvm.sh`. No global installs, no sudo.
- Dependency direction: `apps/desktop → packages/project → packages/engine`. Engine imports nothing from the other two. Engine and project import **no** Node built-ins, Electron or DOM-framework code (Canvas 2D *types* are fine).
- **Time is integer frames** in all data. Seconds appear only in CLI/UI display.
- Project defaults: `width 1080`, `height 1920`, `fps 30`. The engine itself is resolution-agnostic.
- Keyframe `frame` values are **absolute project frames** (spec §7.1).
- Every visual clip has a transform `{ x, y, scale, rotation, opacity, anchorX, anchorY }`, all animatable. Defaults: `x 0, y 0, scale 1, rotation 0 (degrees), opacity 1, anchorX = width/2, anchorY = height/2`.
- Track order = layer order (later tracks draw on top). Clips on one track must not overlap.
- Never silently change project data. Loading or validating a project never writes to it.
- Component `draw` runs only inside the render worker, wrapped by the purity sandbox.
- Output MP4: H.264 video, `QUALITY_HIGH`, keyframe every 1 s, project resolution and fps. (Audio comes in M4; the spike still proves AAC works.)
- CLI exit codes: `0` ok, `1` project/render errors, `2` usage error. Every command supports `--json`.
- Git: local repo only. Commits use the owner's name and email set with `git config --local` (ask the owner in Task 1). Message style is `type(scope): summary`, ending with the `Co-Authored-By` line from the session.

## Review Focus

1. **Broken `project.json`** (JSON syntax error, wrong types, missing file): CLI prints the file, line/column or JSON path and a plain message, exits 1, and never crashes with a stack trace. *(Test in Task 5 and Task 10.)*
2. **A clip using a component that doesn't exist or failed to compile:** that clip draws the error placeholder, the other clips render normally, and the problem names the clip and component. *(Test in Task 7 and Task 10.)*
3. **Keyframes out of order or with duplicate frames:** reported as a problem at the exact path. Never re-sorted silently. *(Test in Task 5.)*
4. **Missing asset file (font/image):** reported as a problem. Clips needing it draw the error placeholder. Text is never drawn with a fallback font. *(Test in Task 9.)*
5. **Export to a path that can't be written, or cancelled/killed mid-export:** clear error, and no half-written MP4 left at the destination (temp file + rename). *(Test in Task 10.)*

---

## File Structure

```
video-app/
  package.json                 workspaces, root scripts (check, test, cli)
  tsconfig.base.json           strict TS settings shared by all packages
  biome.json                   lint + format rules
  vitest.config.ts             test projects: engine, project, desktop
  .gitignore                   node_modules, dist, out, .video-app/, *.mp4 in examples
  packages/engine/
    package.json  tsconfig.json
    src/index.ts               public API re-exports
    src/easing.ts              named easings + cubic-bezier
    src/color.ts               parse/format/lerp #RRGGBB(AA)
    src/keyframes.ts           Animatable<T> type, resolveAnimatable()
    src/props.ts               `p` prop builders → { zod schema, ui meta }
    src/component.ts           defineComponent, ComponentDef, DrawTime, DrawHelpers
    src/transform.ts           Transform type, defaults, applyTransform()
    src/random.ts              seeded hash random
    src/resolve.ts             resolveFrame() → DrawList
    src/render.ts              renderFrame() with per-clip error capture
    src/sandbox.ts             withSandbox(): purity shims around draw
    src/builtins/{rect,text,image,gradient,caption,index}.ts
    test/*.test.ts             + test/fake-ctx.ts (recording 2D context)
  packages/project/
    package.json  tsconfig.json
    src/index.ts
    src/schema.ts              Zod schema for project.json v1 + inferred types
    src/problems.ts            Problem type + helpers
    src/parse.ts               parseProjectText(): JSON with line/col errors
    src/validate.ts            validateProject(): structure + rules + component props
    src/migrate.ts             migrations table (v1 = identity) + version gate
    src/serialize.ts           serializeProject(): stable, pretty JSON
    test/*.test.ts
  apps/desktop/
    package.json  tsconfig.json  build.mjs (esbuild: main, preload, host page, worker)
    src/main/index.ts          entry: CLI dispatch (app UI comes in M2)
    src/main/cli.ts            argument parsing + command handlers + output formatting
    src/main/project-folder.ts loadProjectFolder(): read files, bundle components, list assets
    src/main/bundle-components.ts esbuild bundling of components/ with the `video-app` virtual module
    src/main/render-host.ts    RenderHost: hidden window lifecycle, jobs, watchdog, temp+rename
    src/host/preload.ts        narrow contextBridge API for the host page
    src/host/host.html, host.ts  owns the worker; relays jobs; watchdog heartbeats
    src/worker/render-worker.ts  engine + OffscreenCanvas + assets + encoder
    src/worker/encoder.ts      VideoEncoderBackend interface + WebCodecsMp4Encoder
    test/*.test.ts             bundler/folder unit tests; CLI integration tests
    test/golden/linux/*.png    reference frames
  examples/hello-short/        fixture + example: project.json, components/, assets/fonts/
  spikes/export-webcodecs/     throwaway (Task 2)
```

---

### Task 1: Repository and toolchain

**Files:**
- Create: `package.json`, `tsconfig.base.json`, `biome.json`, `vitest.config.ts`, `.gitignore`, `packages/engine/{package.json,tsconfig.json,src/index.ts}`, `packages/project/{package.json,tsconfig.json,src/index.ts}`, `apps/desktop/{package.json,tsconfig.json}`
- Test: `packages/engine/test/smoke.test.ts`

**Interfaces:**
- Produces: workspace package names `@video-app/engine`, `@video-app/project`, `@video-app/desktop`. Root scripts `npm run typecheck`, `npm run lint`, `npm run arch`, `npm test`, `npm run check` (all four in order). Architecture guardrails (below) that every later task must pass.

- [ ] **Step 1:** Ask the owner for the name and email to use on commits. Run `git init` in `video-app/` and set them with `git config --local user.name/user.email`. Commit the existing `docs/` as the first commit.
- [ ] **Step 2:** Create the root `package.json` (`"private": true`, `"type": "module"`, `"workspaces": ["packages/*", "apps/*"]`, `"engines": {"node": ">=26"}`) and install dev deps pinned to these majors: `typescript@^7.0.2 vitest@^5.1.2 @biomejs/biome esbuild@^0.28.2 @types/node@^26`. Verify `npx tsc -v` prints `Version 7.`. If the TS 7 package exposes its compiler under another bin name, use that name in the `typecheck` script.
- [ ] **Step 3:** `tsconfig.base.json`: `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `module: "NodeNext"`, `target: "ES2024"`, `lib: ["ES2024", "DOM", "WebWorker"]` for engine/desktop. Each package's `tsconfig.json` extends it, with project references so `tsc -b` checks all three.
- [ ] **Step 4: Write the smoke test** `packages/engine/test/smoke.test.ts`: `expect(ENGINE_VERSION).toBe("0.1.0")`, importing `ENGINE_VERSION` from `../src/index.ts`.
- [ ] **Step 5:** Run `npm test`. Expected: FAIL, `ENGINE_VERSION` not exported. Add `export const ENGINE_VERSION = "0.1.0";`. Run `npm run check`. Expected: typecheck, lint and 1 test all pass.
- [ ] **Step 6: Architecture guardrails (machine-enforced, so modularity survives later changes):**
  - `.dependency-cruiser.cjs` (dependency-cruiser@^18.9.0) with `forbidden` rules, all `severity: "error"`: `engine-is-pure` (`packages/engine/src` → anything outside itself except `zod`), `project-depends-only-on-engine` (`packages/project/src` → only itself, `@video-app/engine`, `zod`), `no-upward-deps` (packages → `apps/`), `no-node-or-electron-in-pure-packages` (engine/project → `node:*`, Node core modules, `electron`), `no-deep-imports` (anything → `packages/*/src/**` from outside that package; use the package name), `no-circular`. Script `"arch": "depcruise packages apps --config .dependency-cruiser.cjs"`.
  - Each package's `package.json` has `"exports": { ".": "./src/index.ts" }` only, so deep imports fail to resolve.
  - **Test the guardrail:** add a temporary `import "node:fs"` in `packages/engine/src/index.ts`, run `npm run arch`, expect it to FAIL naming `no-node-or-electron-in-pure-packages`, then remove the import.
  - `CLAUDE.md` at the repo root (read automatically by Claude Code; also symlinked as `AGENTS.md`), under 120 lines: (1) the three-layer map and the dependency rule, (2) the extension-points table copied from spec §7.7, each with a 3–5 line "how to add one" recipe, (3) the hard rules: integer frames, all edits through operations (from M3), never mutate project data silently, `npm run check` must pass before any commit, (4) "**When a request doesn't fit an extension point:** stop and propose where it should plug in (or a new extension point) before writing code. Record the decision in `docs/decisions/`."
  - `docs/decisions/0001-three-layers-and-data-first-timing.md`: a short decision record (context, decision, consequences) for the approach B choice and the layering. Template for later ones.
  - Git `pre-commit` hook (`.githooks/pre-commit`, enabled with `git config --local core.hooksPath .githooks`) that runs `npm run check`.
- [ ] **Step 7: Commit** `chore: scaffold monorepo toolchain and architecture guardrails`.

---

### Task 2: Export spike (throwaway — decides the encoder)

Answers three questions on this Steam Deck before anything depends on them: (a) does Electron 45 encode **H.264 at 1080×1920** and **AAC** through WebCodecs, (b) does a bundled font loaded with `FontFace` in a **worker** render identically on repeated draws, (c) does Electron start without `--no-sandbox` on SteamOS.

**Files:**
- Create: `spikes/export-webcodecs/{package.json,main.mjs,page.html,worker.mjs,README.md}` (plain JS, no build step, Electron 45 + Mediabunny 1.66 as local deps)
- Create: `docs/superpowers/spikes/2026-11-30-export-webcodecs.md` (findings)

- [ ] **Step 1:** In the worker: `canEncodeVideo('avc', { width: 1080, height: 1920 })` and `canEncodeAudio('aac')`, logged to stdout through the main process.
- [ ] **Step 2:** Encode 60 frames (a moving rectangle + text in a bundled font, e.g. Inter from the Inter repo, OFL) at 30 fps with `Output` + `Mp4OutputFormat` + `BufferTarget` + `CanvasSource(offscreenCanvas, { codec: 'avc', bitrate: QUALITY_HIGH, keyFrameInterval: 1 })`, plus 2 s of a 440 Hz sine through `AudioSampleSource` (`f32-planar`, 48 kHz, stereo, `codec: 'aac'`). Write `out.mp4`.
- [ ] **Step 3:** Read `out.mp4` back with `Input` + `ALL_FORMATS` + `BufferSource`. Log duration, video codec, dimensions, audio codec. Also play it in Chrome/VLC and confirm visually.
- [ ] **Step 4:** Draw the same text frame twice in the worker and compare the `getImageData` bytes. They must be identical. Also draw with the font **not yet loaded** to confirm `document.fonts`/`self.fonts` `load()` must be awaited (record what happens).
- [ ] **Step 5:** Launch with and without `--no-sandbox` and record which works.
- [ ] **Step 6:** Write the findings doc with three clear verdicts. **Gate:** if H.264 or AAC encoding fails, stop and bring the findings to the owner. The fallback (bundled FFmpeg behind the same encoder interface) changes Task 9, so the plan must be updated before continuing.
- [ ] **Step 7: Commit** `spike: verify WebCodecs export, font determinism, sandbox on SteamOS`.

---

### Task 3: Easing, color and keyframe resolution (engine)

**Files:**
- Create: `packages/engine/src/{easing.ts,color.ts,keyframes.ts}`
- Test: `packages/engine/test/{easing.test.ts,color.test.ts,keyframes.test.ts}`

**Interfaces:**
- Produces:
  - `type EasingName = "linear"|"hold"|"easeInQuad"|"easeOutQuad"|"easeInOutQuad"|"easeInCubic"|"easeOutCubic"|"easeInOutCubic"|"easeInBack"|"easeOutBack"|"easeInOutBack"`
  - `type Easing = EasingName | { cubicBezier: [number, number, number, number] }`
  - `EASING_NAMES: readonly EasingName[]`, `ease(easing: Easing, t: number): number` (t clamped to 0..1)
  - `parseColor(s: string): [r,g,b,a] | null` (accepts `#RRGGBB`, `#RRGGBBAA`, case-insensitive), `formatColor(rgba): string` (lowercase `#rrggbb`, or `#rrggbbaa` when a < 255), `lerpColor(a: string, b: string, t: number): string`
  - `interface Keyframe<T> { frame: number; value: T; easing?: Easing }` — easing applies to the segment **leaving** this keyframe; default `"linear"`.
  - `type Animatable<T> = T | { keyframes: Keyframe<T>[] }`, `isKeyframed(v): v is { keyframes: … }`
  - `resolveAnimatable<T>(v: Animatable<T>, frame: number, kind: "number"|"int"|"color"|"discrete"): T`

- [ ] **Step 1: Write failing tests:**
  - `ease("linear", 0.25) === 0.25`; `ease("hold", 0.99) === 0`; `ease("easeOutCubic", 0.5) ≈ 0.875`; `ease("easeInOutQuad", 0.25) === 0.125`; `ease({cubicBezier:[0.25,0.1,0.25,1]}, 0.5)` ≈ `0.8024` (±1e-3, CSS `ease`); out-of-range t is clamped: `ease("linear", 1.5) === 1`.
  - `parseColor("#22D3A6")` → `[34,211,166,255]`; `parseColor("red") === null`; `lerpColor("#000000","#ffffff",0.5) === "#808080"` (round half up); `lerpColor("#ff000000","#ff0000ff",0.5) === "#ff000080"`.
  - Keyframes `[{frame:10,value:0,easing:"linear"},{frame:20,value:100}]`: frame 5 → 0 (before first = first), 15 → 50, 25 → 100 (after last = last), 20 → 100. Static `42` → 42 at any frame. `kind:"int"` rounds (`15.5 → 16`). `kind:"discrete"` holds the previous keyframe's value until the next frame. Single keyframe → its value everywhere.
- [ ] **Step 2:** Run `npx vitest run packages/engine/test/easing.test.ts packages/engine/test/color.test.ts packages/engine/test/keyframes.test.ts`. Expected: FAIL (modules missing).
- [ ] **Step 3:** Implement. Cubic-bezier: solve x→t by Newton iterations with a bisection fallback (the standard approach used by CSS). Back easings use overshoot constant `1.70158`. `resolveAnimatable` assumes keyframes are already validated (ascending, unique). Validation lives in the project package (Task 5).
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5: Commit** `feat(engine): easing, colors and keyframe resolution`.

---

### Task 4: Prop schemas and the component contract (engine)

**Files:**
- Create: `packages/engine/src/{props.ts,component.ts,random.ts}`
- Test: `packages/engine/test/{props.test.ts,component.test.ts,random.test.ts}`

**Interfaces:**
- Consumes: `Animatable`, `Easing` (Task 3).
- Produces:
  - `p` builders, each returning `PropDef`: `p.text({default?, multiline?})`, `p.number({default?, min?, max?, step?, animatable?=true})`, `p.int({…same, animatable?=true})`, `p.color({default?, animatable?=true})`, `p.boolean({default?})`, `p.select({options: string[], default?})`, `p.asset({kind: "image"|"font"|"audio"})`, `p.list(item: PropDef, {default?})`, `p.object(shape: Record<string, PropDef>, {default?})`.
  - `interface PropDef { kind: PropKind; animatable: boolean; default: unknown; meta: {min?, max?, step?, options?, multiline?, assetKind?}; schema: ZodType /* validates a static value */; item?: PropDef; shape?: Record<string, PropDef> }`
  - `propValueSchema(def: PropDef): ZodType` — accepts the static value, or (if animatable) `{ keyframes: [{frame: int>=0, value, easing?}] (min 1) }`.
  - `defineComponent<P>(def: { name: string; props: Record<string, PropDef>; draw: DrawFn<P> }): ComponentDef<P>` — validates `name` matches `/^[A-Z][A-Za-z0-9]*$/`, else throws.
  - `type DrawFn<P> = (ctx: OffscreenCanvasRenderingContext2D, props: P, time: DrawTime, h: DrawHelpers) => void`
  - `interface DrawTime { frame: number; clipFrame: number; clipDuration: number; progress: number /* clipFrame / clipDuration */; fps: number; width: number; height: number; random(seed: number): number /* [0,1), stable per clip id + seed */ }`
  - `interface DrawHelpers { image(assetId: string): ImageBitmap; font(assetId: string): string /* CSS family name */; drawComponent(name: string, props: Record<string, unknown>): void; ease: typeof ease; lerp(a: number, b: number, t: number): number }` — `image`/`font` throw `MissingAssetError` if absent.
  - `type ComponentRegistry = ReadonlyMap<string, ComponentDef<any>>`, `defaultProps(def): Record<string, unknown>`
  - `seededRandom(clipId: string, seed: number): number` (FNV-1a hash of `${clipId}:${seed}` → mulberry32 → [0,1))

- [ ] **Step 1: Write failing tests:**
  - `propValueSchema(p.number({min:0,max:10}))` accepts `5` and `{keyframes:[{frame:0,value:1}]}`, rejects `11` and `"5"`. `p.text()` rejects `{keyframes:[…]}` (not animatable). `p.color()` rejects `"red"`, accepts `"#ff00aa"`. `p.select({options:["a","b"]})` rejects `"c"`. `p.list(p.object({label:p.text(), value:p.number({min:0})}))` accepts `[{label:"x",value:1}]`, rejects `[{label:"x",value:-1}]`.
  - `defaultProps` of `{size: p.number({default: 3}), on: p.boolean()}` → `{size: 3, on: false}` (defaults when unspecified: text `""`, number/int `0` clamped to min, color `"#ffffff"`, boolean `false`, select first option, list `[]`, asset `""`).
  - `defineComponent({name: "barChart", …})` throws `/PascalCase/`.
  - `seededRandom("c1", 7)` equals itself across calls, differs from `seededRandom("c2", 7)`, and is in `[0,1)` for 1000 seeds.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement with Zod 4 (`npm i zod@^4.6.7 -w @video-app/engine`).
- [ ] **Step 4:** Run the tests. Expected: PASS. Export everything from `src/index.ts`.
- [ ] **Step 5: Commit** `feat(engine): prop schemas and component contract`.

---

### Task 5: Project schema, parsing, validation, serialization (project)

**Files:**
- Create: `packages/project/src/{schema.ts,problems.ts,parse.ts,validate.ts,migrate.ts,serialize.ts,index.ts}`
- Test: `packages/project/test/{parse.test.ts,validate.test.ts,serialize.test.ts,migrate.test.ts}`

**Interfaces:**
- Consumes: `ComponentRegistry`, `PropDef`, `propValueSchema`, `EASING_NAMES` (Tasks 3–4).
- Produces:
  - Types inferred from Zod: `Project { schemaVersion: 1; settings: Settings; assets: Asset[]; tracks: Track[] }`, `Settings { width; height; fps; durationFrames; background }` (`background` is a color), `Asset { id; type: "image"|"font"|"audio"; path /* relative to project folder */ }`, `Track = VisualTrack | AudioTrack`, `VisualTrack { id; name; kind: "visual"; clips: VisualClip[] }`, `VisualClip { id; component; from: int>=0; duration: int>=1; props: Record<string, unknown>; transform?: Partial<Record<TransformKey, Animatable<number>>> }`, `AudioTrack { id; name; kind: "audio"; clips: AudioClip[] }`, `AudioClip { id; asset; from; duration; volume?: number /* 0..2, default 1 */ }`.
  - `interface Problem { severity: "error"|"warning"; code: ProblemCode; message: string; path: (string|number)[]; clipId?: string; file?: string; line?: number; column?: number }`
  - `type ProblemCode = "json-syntax"|"schema"|"unsupported-version"|"duplicate-id"|"clip-overlap"|"clip-out-of-range"|"keyframes-unordered"|"unknown-component"|"invalid-prop"|"unknown-prop"|"unknown-asset"|"asset-kind-mismatch"|"component-build"|"missing-asset-file"`
  - `parseProjectText(text: string, file?: string): { json: unknown } | { problem: Problem }` — on syntax error, gives a 1-based line/column.
  - `validateProject(json: unknown, components: ComponentRegistry): { project: Project | null; problems: Problem[] }` — `project` is null only when the structure itself is unusable (`json-syntax`, `schema`, `unsupported-version`). Prop-level problems leave `project` non-null.
  - `CURRENT_SCHEMA_VERSION = 1`, `migrate(json): { json; fromVersion } | { problem }` — a newer version gives an `unsupported-version` error.
  - `serializeProject(p: Project): string`
  - `hasErrors(problems: Problem[]): boolean`

- [ ] **Step 1: Write failing tests** (use a tiny inline registry with a `Box` component: `size: p.number({min:0, default:100})`, `fill: p.color()`, `label: p.text()`):
  - `parseProjectText('{\n  "a": 1,\n}')` → problem `json-syntax`, `line: 3`.
  - A minimal valid project (one visual track, one `Box` clip) → `problems: []`.
  - Two clips on one track at `from:0,duration:30` and `from:20,duration:30` → `clip-overlap` on the second clip's path `["tracks",0,"clips",1]`.
  - Clip `from:440,duration:20` with `durationFrames:450` → `clip-out-of-range` **warning** (not error).
  - Keyframes `[{frame:10},{frame:5}]` on `props.size` → `keyframes-unordered` at path `["tracks",0,"clips",0,"props","size","keyframes",1]`. Duplicate frames give the same code.
  - Clip `component:"Nope"` → `unknown-component`, `clipId` set, project still returned.
  - `props.size: -5` → `invalid-prop`. `props.colour: "#fff"` → `unknown-prop` **warning**. Both keep the original values in the returned project (deep-equal to input).
  - Duplicate ids anywhere (tracks/clips/assets) → `duplicate-id`.
  - `schemaVersion: 2` → `unsupported-version`, `project: null`.
  - Validation never mutates its input (`structuredClone` before vs after deep-equal).
  - `serializeProject`: key order `schemaVersion, settings, assets, tracks`. Clip keys are `id, component, from, duration, props, transform`. `props`/`transform` keys sorted alphabetically. 2-space indent, trailing `\n`. Round trip `serialize(validate(parse(serialize(p))))` is byte-identical.
- [ ] **Step 2:** Run `npx vitest run packages/project`. Expected: FAIL.
- [ ] **Step 3:** Implement. Order: parse → migrate → Zod structural schema (props as `Record<string, unknown>`) → rules pass (ids, overlap, ranges, keyframe order incl. transform keyframes) → props pass (per clip, per declared prop: `propValueSchema(def).safeParse`; unknown keys → warning). Convert Zod issues into `schema` problems with their `path`.
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5: Commit** `feat(project): schema v1, validation and stable serialization`.

---

### Task 6: Resolve a frame into a draw list (engine)

**Files:**
- Create: `packages/engine/src/{transform.ts,resolve.ts}`
- Test: `packages/engine/test/resolve.test.ts`

**Interfaces:**
- Consumes: Tasks 3–4. Takes a structurally-typed project input (`ResolvableProject`, a minimal interface the project package's `Project` satisfies; the engine doesn't import the project package).
- Produces:
  - `type TransformKey = "x"|"y"|"scale"|"rotation"|"opacity"|"anchorX"|"anchorY"`, `interface Transform { x; y; scale; rotation; opacity; anchorX; anchorY }` (all numbers), `defaultTransform(width, height): Transform`
  - `interface DrawItem { clipId: string; component: string; props: Record<string, unknown>; transform: Transform; time: Omit<DrawTime, "random"> ; propIssues: string[] /* props that fell back to default */ }`
  - `interface DrawList { frame: number; width: number; height: number; background: string; items: DrawItem[] }`
  - `resolveFrame(project: ResolvableProject, components: ComponentRegistry, frame: number): DrawList`

- [ ] **Step 1: Write failing tests:**
  - A clip with `from:30,duration:60` is active at frames 30 and 89, inactive at 29 and 90 (the end is exclusive).
  - Two visual tracks: track 0 items come before track 1 items (draw order). Audio tracks produce no items.
  - `transform.x` keyframes `[{frame:30,value:-200,easing:"linear"},{frame:45,value:0}]` → at frame 40, `x ≈ -66.667`. Omitted transform keys → defaults (`anchorX:540`, `anchorY:960` for 1080×1920).
  - Animatable `int` prop resolves rounded. Color prop resolves via `lerpColor`.
  - A prop whose value fails its schema → default value used, its name in `propIssues`. A missing prop → default, **not** in `propIssues`.
  - Unknown component → the item is still produced (`component` kept) so the renderer can draw a placeholder.
  - `time.clipFrame === frame - from`, `progress === clipFrame / duration`.
  - `resolveFrame` with frame `< 0` or `>= durationFrames` throws `RangeError`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement as a pure function. No canvas use.
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5: Commit** `feat(engine): resolve frames into draw lists`.

---

### Task 7: Render, sandbox and built-in components (engine)

**Files:**
- Create: `packages/engine/src/{render.ts,sandbox.ts}`, `packages/engine/src/builtins/{rect.ts,text.ts,image.ts,gradient.ts,caption.ts,index.ts}`
- Test: `packages/engine/test/{render.test.ts,sandbox.test.ts,builtins.test.ts}`, `packages/engine/test/fake-ctx.ts`

**Interfaces:**
- Consumes: Tasks 3–6.
- Produces:
  - `interface RenderAssets { images: ReadonlyMap<string, ImageBitmap>; fonts: ReadonlyMap<string, string /* family */> }`
  - `interface ClipError { clipId: string; component: string; frame: number; message: string; kind: "unknown-component"|"draw-threw"|"missing-asset"|"impure-call" }`
  - `renderFrame(list: DrawList, ctx: OffscreenCanvasRenderingContext2D, components: ComponentRegistry, assets: RenderAssets, skip?: ReadonlySet<string> /* clip ids the watchdog disabled */): { errors: ClipError[] }`
  - `withSandbox<T>(fn: () => T): T` — while `fn` runs: `Math.random`, `Date.now`, `new Date()` with no args, `performance.now`, `setTimeout`, `setInterval`, `requestAnimationFrame`, `fetch`, `XMLHttpRequest`, `WebSocket`, `importScripts` throw `ImpureCallError("<name> is not allowed in draw(); use time.random(seed) / time.frame")`. Restores the originals afterwards, even if `fn` throws.
  - `BUILTIN_COMPONENTS: ComponentRegistry` with `Rect {w,h,fill,radius}`, `Text {text,font(asset),size,color,align("left"|"center"|"right"),maxWidth,lineHeight}`, `Image {asset,w,h,fit("cover"|"contain"|"stretch")}`, `Gradient {from,to,angle}` (full frame), `Caption {text,font(asset),size,color,boxColor,padding,y}`. Shapes are positioned around the canvas center, so the default transform centers them.
  - `ERROR_PLACEHOLDER_COLOR = "#ff2d55"`

- [ ] **Step 1: Write `test/fake-ctx.ts`:** a recording stand-in that implements the `OffscreenCanvasRenderingContext2D` members used (save/restore/translate/rotate/scale/globalAlpha/fillStyle/fillRect/fillText/measureText/drawImage/beginPath/roundRect/fill/font/textAlign/textBaseline/setTransform) and records each call as `{op, args}`.
- [ ] **Step 2: Write failing tests:**
  - Render order: two `Rect` items → `fillRect`/`fill` calls appear in list order, each wrapped in `save`…`restore`.
  - Transform application order per item: `translate(x+anchorX, y+anchorY)` → `rotate(rotation·π/180)` → `scale(scale, scale)` → `translate(-anchorX, -anchorY)`. `globalAlpha` = opacity.
  - Background: the first call fills `0,0,width,height` with `list.background`.
  - A component whose draw throws → `errors[0].kind === "draw-threw"`, a `#ff2d55` placeholder rectangle recorded for that clip, and the **next** item still renders.
  - Unknown component → `kind: "unknown-component"` + placeholder.
  - A component calling `Math.random()` → `kind: "impure-call"`, and `Math.random` works again after `renderFrame` returns.
  - `h.image("missing")` → `kind: "missing-asset"` + placeholder.
  - Ids in `skip` → placeholder, draw never called.
  - `Text` with `maxWidth` wraps on word boundaries using `measureText` (fake returns `text.length * 10`): `"aaa bbb ccc"` at `maxWidth: 70` → 2 `fillText` lines.
- [ ] **Step 3:** Run. Expected: FAIL.
- [ ] **Step 4:** Implement. `h.drawComponent` resolves names from the registry passed to `renderFrame` and draws inside the current transform with the same sandbox and time.
- [ ] **Step 5:** Run. Expected: PASS.
- [ ] **Step 6: Commit** `feat(engine): renderer, purity sandbox and built-in components`.

---

### Task 8: Load a project folder and bundle components (desktop, Node side)

**Files:**
- Create: `apps/desktop/src/main/{project-folder.ts,bundle-components.ts}`
- Test: `apps/desktop/test/{bundle-components.test.ts,project-folder.test.ts}` with fixture folders under `apps/desktop/test/fixtures/`

**Interfaces:**
- Consumes: `parseProjectText`, `validateProject`, `Problem` (Task 5).
- Produces:
  - `bundleComponents(projectDir: string): Promise<{ code: string | null; problems: Problem[] }>` — bundles every `components/*.ts` (not `components/lib/`) into **one ESM string** whose default export is `ComponentDef[]`. esbuild options: `platform: "browser"`, `format: "esm"`, `bundle: true`, `sourcemap: "inline"`. Resolves bare imports from the project's own `node_modules`. A plugin maps the import `video-app` to a virtual module `export const { defineComponent, p, ease } = globalThis.__VIDEO_APP__;`. Any `node:*` import, Node built-in name or `electron` gives a problem `{code: "component-build", file, line, column, message: "'fs' is not available to components"}`.
  - `interface LoadedProject { dir: string; projectFile: string; json: unknown | null; componentCode: string | null; assetFiles: Map<string /* asset id */, string /* absolute path */>; problems: Problem[] }`
  - `loadProjectFolder(dir: string): Promise<LoadedProject>` — reads `project.json` (missing → problem `schema` "project.json not found"), parses it, bundles components, and resolves asset paths (missing file → `missing-asset-file` error). **Read-only.** Full prop validation happens later in the worker, once component schemas exist (Task 9).

- [ ] **Step 1: Write failing tests:**
  - Fixture `ok/` with `components/Badge.ts` importing `{ defineComponent, p } from "video-app"` and a helper from `components/lib/util.ts` → `code` non-null, contains no source path of `video-app`, problems `[]`.
  - Fixture `node-import/` whose component imports `fs` → `code: null`, one problem `component-build` with `file` ending `Bad.ts` and `line` 1.
  - Fixture `syntax-error/` → `component-build` with line/column.
  - Fixture `missing-asset/` (asset path not on disk) → `missing-asset-file` problem with the asset id in `message`.
  - `loadProjectFolder` doesn't change any file's mtime in the fixture (compare before/after).
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement with esbuild's JS API.
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5: Commit** `feat(desktop): project folder loading and component bundling`.

---

### Task 9: Render host — hidden window, worker, watchdog, encoder (desktop)

**Files:**
- Create: `apps/desktop/build.mjs`, `apps/desktop/src/main/render-host.ts`, `apps/desktop/src/host/{preload.ts,host.html,host.ts}`, `apps/desktop/src/worker/{render-worker.ts,encoder.ts}`
- Modify: `apps/desktop/package.json` (deps `electron@^45.5.0`, `mediabunny@^1.66.5`; script `build`)
- Test: `apps/desktop/test/render-host.test.ts` (integration: launches Electron)

**Interfaces:**
- Consumes: `LoadedProject` (Task 8), engine `resolveFrame`/`renderFrame`/`withSandbox`/`BUILTIN_COMPONENTS`/`defineComponent`/`p`/`ease`, project `validateProject`/`Problem`.
- Produces:
  - `class RenderHost { static start(opts?: { frameTimeoutMs?: number /* default 3000 */ }): Promise<RenderHost>; renderFrame(p: LoadedProject, frame: number): Promise<{ png: Uint8Array; problems: Problem[]; clipErrors: ClipError[] }>; exportMp4(p: LoadedProject, outPath: string, onProgress?: (done: number, total: number) => void, signal?: AbortSignal): Promise<{ problems: Problem[]; clipErrors: ClipError[] }>; close(): Promise<void> }`
  - `interface VideoEncoderBackend { start(o: {width; height; fps}): Promise<void>; addFrame(canvas: OffscreenCanvas, frameIndex: number): Promise<void>; finish(): Promise<Uint8Array>; cancel(): Promise<void> }` and `class WebCodecsMp4Encoder implements VideoEncoderBackend` (H.264, `QUALITY_HIGH`, `keyFrameInterval: 1`). This interface is the FFmpeg-fallback swap point.
  - Worker message protocol (typed union in `src/worker/protocol.ts`): `load {project json, componentCode, assets: {id, kind, bytes}[]}` → `loaded {problems}`. `render {frame}` → `frame {png bytes, clipErrors}`. `export {}` → `progress {done,total}`*, `done {mp4 bytes}`. `drawing {clipId}` sent before each clip draw (watchdog). `fatal {message}`.
- Behavior:
  - The worker installs `globalThis.__VIDEO_APP__`, imports `componentCode` from a Blob URL **inside `withSandbox`**, merges it with `BUILTIN_COMPONENTS` (project components win on name clash, with a warning), runs `validateProject`, and loads fonts with `FontFace` + `self.fonts.add` (awaited) and images with `createImageBitmap`. A font that fails to load is a `missing-asset` clip error for clips using it, never a fallback.
  - Watchdog (host page): if no `frame`/`progress` message arrives within `frameTimeoutMs` after a `drawing {clipId}`, terminate the worker, start a new one, re-`load`, add `clipId` to the skip set, and retry the frame. The resulting `clipErrors` include `{kind: "draw-threw", message: "draw() took longer than 3000 ms and was stopped"}`.
  - `exportMp4` writes to `outPath + ".partial"` and renames on success. It deletes the partial file on error or abort. If the destination folder doesn't exist or isn't writable, it fails **before rendering** with a clear message.
  - Main process: `BrowserWindow({ show: false, webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, preload } })`. The preload exposes only `hostApi.onJob(cb)` and `hostApi.reply(msg)`. Sandbox flags follow the Task 2 findings.

- [ ] **Step 1:** `build.mjs` bundles four entries with esbuild into `apps/desktop/dist/`: `main.cjs` (node, external `electron`), `preload.cjs`, `host.js` (browser), `render-worker.js` (browser, module worker). Copy `host.html`. Add `npm run build -w @video-app/desktop`.
- [ ] **Step 2: Write failing integration tests** (vitest, `testTimeout: 60000`, use fixtures from Task 8 + inline ones):
  - `renderFrame` on fixture `ok/` frame 0 → PNG decodes (pngjs) to 1080×1920, and the top-left pixel equals the project background.
  - A component with `while(true){}` in draw → resolves within 10 s. `clipErrors` names that clip. The pixel at that clip's position is `#ff2d55`, and another clip in the same frame rendered.
  - A component calling `Date.now()` → `impure-call` clip error.
  - `exportMp4` of a 30-frame fixture → file exists. Read back with Mediabunny `Input`: duration ≈ 1.0 s (±0.05), codec `avc`, 1080×1920. No `.partial` left.
  - `exportMp4` with an `AbortSignal` aborted at frame 10 → rejects with `AbortError`, and neither `out.mp4` nor `out.mp4.partial` exists.
  - `exportMp4` to `/nonexistent-dir/x.mp4` → rejects with a message containing `cannot write`, and no frames were rendered (progress callback never called).
  - Render the same frame twice → identical PNG bytes.
- [ ] **Step 3:** Run `npm run build -w @video-app/desktop && npx vitest run apps/desktop/test/render-host.test.ts`. Expected: FAIL.
- [ ] **Step 4:** Implement.
- [ ] **Step 5:** Run. Expected: PASS.
- [ ] **Step 6: Commit** `feat(desktop): render host with worker isolation, watchdog and MP4 export`.

---

### Task 10: CLI, example project and golden frames (desktop)

**Files:**
- Create: `apps/desktop/src/main/{index.ts,cli.ts}`, `examples/hello-short/{project.json,components/TitleSlam.ts,components/BarChart.ts,assets/fonts/Inter-Bold.ttf,assets/fonts/LICENSE.txt}`, `apps/desktop/test/cli.test.ts`, `apps/desktop/test/golden.test.ts`, `apps/desktop/test/golden/linux/hello-short-{0,45,200,420}.png`
- Modify: root `package.json` — script `"cli": "npm run build -w @video-app/desktop && electron apps/desktop/dist/main.cjs"`

**Interfaces:**
- Consumes: `loadProjectFolder` (Task 8), `RenderHost` (Task 9), `validateProject`, `serializeProject`, `hasErrors`.
- Produces — commands (`npm run cli -- <command> …`):
  - `validate <dir> [--json]` — full validation. Builds the components, then validates props through the render host's `load` (no frame rendered). Prints problems grouped by file, as `error`/`warning` lines with path and line/col. Exit 1 if any error.
  - `inspect <dir> [--json]` — settings, tracks → clips (id, component, `from`–`to` in frames and seconds), and every component's props (kind, default, min/max, animatable). This is the agent-facing summary.
  - `render-frame <dir> --frame N --out file.png [--json]` — exit 2 if N is out of range (`frame must be between 0 and 449`).
  - `export <dir> --out file.mp4 [--json]` — progress line (`Rendering 123/450`) on a TTY; with `--json`, newline-delimited `{type:"progress"}` then `{type:"done", out, seconds}`.
  - `--json` output shape for every command: `{ ok: boolean, problems: Problem[], clipErrors: ClipError[], ...commandFields }`.
  - Unknown command or missing args → usage text, exit 2.
- `examples/hello-short`: a 15 s (450-frame) short using `Gradient` background, `TitleSlam` (0–90), `BarChart` (90–360) with transform keyframes, `Caption` (105–345) and an outro `Text` (360–450). Bundled Inter font (OFL license file included).

- [ ] **Step 1: Write failing CLI tests** (spawn `electron apps/desktop/dist/main.cjs …`, capture stdout and exit code):
  - `validate examples/hello-short --json` → `ok: true`, exit 0.
  - `validate` on the `syntax-error` project fixture → exit 1, and stdout contains `project.json:3:` (file:line:col).
  - `render-frame examples/hello-short --frame 9999 --out x.png` → exit 2, message `frame must be between 0 and 449`.
  - `inspect examples/hello-short --json` → `tracks[0].clips` has 4+ entries, and `components.BarChart.props.barGrowFrames.kind === "int"`.
  - `export examples/hello-short --out <tmp>/a.mp4 --json` → last line `{type:"done"}`, exit 0, file readable as 15 s ±0.05.
  - `frobnicate` → exit 2 with usage text.
- [ ] **Step 2: Write `golden.test.ts`:** render frames 0, 45, 200, 420 of `hello-short` and compare each to `test/golden/linux/hello-short-N.png` with pixelmatch `threshold: 0.1`, allowing ≤ 0.1 % differing pixels. If a golden file is missing, the test writes it and fails with `golden created, review and commit it`. Updating is explicit: `UPDATE_GOLDEN=1 npm test`.
- [ ] **Step 3:** Run. Expected: FAIL.
- [ ] **Step 4:** Implement `cli.ts` (plain `process.argv` parsing, no CLI framework needed) and the example project.
- [ ] **Step 5:** Run with `UPDATE_GOLDEN=1` once, **open the four PNGs and the exported MP4 and look at them** (and show them to the owner), then run normally. Expected: PASS.
- [ ] **Step 6:** Run `npm run check`. Expected: everything passes.
- [ ] **Step 7: Commit** `feat(desktop): CLI (validate, inspect, render-frame, export) with example project and golden frames`.

---

---

### Task 11: Automated versioning (runs right after Task 1)

Owner requirement: version numbers are **computed, never declared**. `main` holds releases only. Every merge into `main` that contains a `feat` or `fix` becomes a tagged release automatically.

**Files:**
- Create: `commitlint.config.js`, `.githooks/commit-msg`, `cliff.toml`, `.github/workflows/ci.yml`, `.github/workflows/release-preview.yml`, `.github/workflows/release.yml`, `docs/VERSIONING.md`, `docs/decisions/0002-automated-versioning.md`, `scripts/next-version.sh`
- Modify: `.githooks/pre-commit` (refuse commits on `main`), root `package.json` (devDeps `@commitlint/cli@^21.3.0 @commitlint/config-conventional@^21 git-cliff@^2.14.2`; scripts `version:next`, `changelog`), all `package.json` `"version"` fields → `"0.0.0"`, `CLAUDE.md` (short "Commits and versions" section pointing at docs/VERSIONING.md)
- Modify: `packages/engine/src/index.ts` + `packages/engine/test/smoke.test.ts`: remove `ENGINE_VERSION` and the smoke test (a hand-typed version number is exactly the drift this task removes). Make sure the `unit` project still passes with no tests until Task 3 adds some.

**Interfaces:**
- Produces: `npm run version:next` prints the version the current branch would release as (e.g. `0.1.0`), or `none` if nothing releasable. `npm run changelog` prints the full changelog from tags. **The only source of the app version is git tags (`vX.Y.Z`).** Later build steps read it with `git describe --tags --abbrev=0` (fallback `0.0.0-dev`).

**Rules (exact):**
- Commit format: Conventional Commits, enforced locally (commit-msg hook) and in CI. Allowed types: `feat, fix, perf, refactor, docs, test, build, ci, chore, style, revert, spike`. Breaking = `!` after the type/scope **or** a `BREAKING CHANGE:` footer. Header ≤ 100 chars. The `Co-Authored-By` trailer must pass.
- Bump (git-cliff `[bump]`, pre-1.0): `features_always_bump_minor = true`, `breaking_always_bump_major = false`, `initial_tag = "v0.1.0"`. Result: breaking or feat → minor, otherwise fix/perf → patch. `docs/test/build/ci/chore/style/refactor/spike` only → **no release**. Commit parsers skip merge commits (`^Merge`). `cliff.toml` has a commented block, "**1.0 switch**: set both to false", and docs/VERSIONING.md explains that flipping it is the owner's decision only.
- Changelog groups: **Breaking**, **Added** (feat), **Fixed** (fix), **Performance** (perf). Other types are hidden.
- `pre-commit` additionally fails with `Commits on main are not allowed. main is for releases. Use a feature branch.` when the current branch is `main`.
- PRs into `main` are merged with a **merge commit** (not squash), so the individual commit labels survive. Note this in VERSIONING.md.
- Workflows (pin actions: `actions/checkout@v7`, `actions/setup-node@v7` with `node-version: 26`, `marocchino/sticky-pull-request-comment@v3`; `fetch-depth: 0` wherever git-cliff runs; use the repo's own `npx git-cliff` so CI and local use the same version):
  - `ci.yml`: on `push` (all branches) and `pull_request`: `npm ci`, `npm run check:fast`, and on PRs `npx commitlint --from origin/${{ github.base_ref }} --to HEAD`. (Electron integration tests join CI later under `xvfb-run`; out of scope here.)
  - `release-preview.yml`: on `pull_request` to `main`: compute the bumped version and the unreleased changelog and post a sticky comment: `Merging this releases **vX.Y.Z**` + counts per group + the changelog, or `Merging this creates no release (only docs/chores/tests).`
  - `release.yml`: on `push` to `main`, `permissions: contents: write`: compute the bumped version. If it's releasable and the tag doesn't exist, create the annotated tag `vX.Y.Z` and a GitHub Release (`gh release create`) whose notes are that version's changelog. **No commits back to main.**
- `scripts/next-version.sh`: the shared logic used by `version:next` and both release workflows, so the number is computed one way everywhere.

- [ ] **Step 1: Write failing checks** as a small script test `scripts/test-versioning.sh` that builds a throwaway repo in a temp dir (copying `cliff.toml`, `commitlint.config.js` and `scripts/next-version.sh`) and asserts:
  - no tags + commits `chore: a`, `fix: b` → `0.1.0` (initial).
  - tag `v0.1.0` + `fix: c` → `0.1.1`. + `feat: d` → `0.2.0`. + `feat!: e` → `0.2.0` (pre-1.0 breaking = minor). + only `docs: f` → `none`.
  - a `Merge branch 'x'` commit is ignored.
  - commitlint rejects `added stuff` and `Feat: x`, and accepts `feat(engine): add easing` and `fix!: drop field`.
  Wire it as `npm run test:versioning` (part of `check:fast`).
- [ ] **Step 2:** Run it. Expected: FAIL (configs missing).
- [ ] **Step 3:** Implement the configs, hooks, script, workflows and docs. `docs/VERSIONING.md`, in plain English: how commit labels map to versions (with the table), how to preview (`npm run version:next`, PR comment), what happens on merge, the 1.0 switch, and "never hand-edit a version number."
- [ ] **Step 4:** Run `npm run test:versioning` and `npm run check:fast`. Expected: PASS. Verify the hook: `git commit --allow-empty -m "bad message"` is rejected, and run the `main` guard against a temp repo, **not** this one.
- [ ] **Step 5:** Validate the workflow YAML syntax locally (e.g. `npx --yes @action-validator/cli` or parse with a YAML parser). They can't run until pushed.
- [ ] **Step 6: Commit** `ci: automate versioning from conventional commits`.

---

### Task 12: Documentation hygiene (runs right after Task 11)

Owner requirement: docs stay organized, slim and current **by machine checks, not memory**. No hard size limits. Growth is handled by structure (hub + topic files), and size is reported but never blocks.

**Files:**
- Create: `scripts/docs/check-references.ts`, `scripts/docs/check-docs-touched.ts`, `scripts/docs/generate.ts`, `scripts/docs/size-report.ts`, `docs/doc-map.json`, `docs/README.md` (docs index), `docs/guide/.gitkeep`, `docs/generated/.gitkeep`, `docs/archive/README.md`, `docs/decisions/0003-documentation-hygiene.md`, `README.md` (hub: what it is, how to run, links — replace or create), tests in `scripts/docs/test/*.test.ts`
- Modify: `CLAUDE.md` (a "Docs" section: the doc map, hub rule, generated-docs rule, `Docs: unaffected` trailer), root `package.json` (scripts `docs:gen`, `docs:check`, `docs:size`; `docs:check` joins `check:fast`), `vitest.config.ts` (`scripts/**/test` in `unit`), `.github/workflows/ci.yml` (PR job runs `check-docs-touched`), `.github/workflows/release-preview.yml` (append the size report to the sticky comment), `.dependency-cruiser.cjs` only if `scripts/` needs a rule

**Interfaces:**
- `docs/doc-map.json`: `{ "areas": [ { "name": string, "code": string[] /* globs */, "docs": string[] /* paths or globs */ } ] }`. Initial areas: `engine` (`packages/engine/src/**`), `project-format` (`packages/project/src/**`), `desktop` (`apps/desktop/src/**`), `tooling` (`package.json`, `.github/**`, `.githooks/**`, `scripts/**`, `cliff.toml`, `commitlint.config.js`), each mapped to the existing docs that describe it (CLAUDE.md, VERSIONING.md, the spec, README). Every glob must match at least one file (checked).
- `check-references`: scans `README.md`, `CLAUDE.md`, `docs/**/*.md` **except** `docs/archive/**`, `docs/superpowers/**` and `docs/decisions/**` (history may mention things that no longer exist). It fails on any of:
  - an inline-code or link path that looks like a repo path (contains `/` or ends in a known extension) and doesn't exist;
  - `npm run <name>` where `<name>` isn't a root or workspace script;
  - a relative markdown link to a missing file or a missing `#heading` anchor;
  - a CLI invocation `video-app <cmd>` / `npm run cli -- <cmd>` whose `<cmd>` isn't in the CLI command list. That list is read from `docs/generated/cli.md` once it exists; skip the rule until then.
  An escape hatch for intentional examples: the HTML comment `<!-- docs-check: ignore-next-line -->`. Output: `file:line: <problem>` per finding.
- `check-docs-touched --base <ref>`: for the changed files between base and HEAD, find the matched areas. For each area, pass if any of its docs changed **or** any commit in range has a trailer `Docs: unaffected — <reason>` (the reason is required, non-empty). Otherwise fail, naming the area, its docs, and the trailer escape. Docs-only and test-only changes need nothing.
- `generate.ts`: a registry of generators `{ out: string; generate(): Promise<string> }[]` that writes `docs/generated/*.md` with a header `<!-- GENERATED by npm run docs:gen — do not edit -->`. `docs:check` re-runs the generators in memory and fails if any committed file differs. It starts with **zero generators**. Later tasks register theirs (CLI commands in Task 10, built-in component props in Task 7) — add that obligation to CLAUDE.md's recipes.
- **Orphan check** (part of `check-references`): every `.md` under `docs/` (except `docs/archive/**`, `docs/decisions/**`, `docs/superpowers/**`, `docs/generated/**`) must be (a) linked from `README.md`, `CLAUDE.md` or `docs/README.md` (directly or via a doc they link to), **and** (b) listed under some area's `docs` in `docs/doc-map.json`. Failing either → `docs/guide/x.md: orphan doc — link it from a hub and map it, merge it, or delete it`.
- `size-report.ts`: prints a markdown table of every doc's line count and the delta vs the base ref, flagging growth over 25 % or the largest doc, plus a **staleness column**: for each mapped doc, the number of commits touching its area's code since the doc's last commit, listing any doc with ≥ 10. **Informational only, exit 0 always.**
- Archive rule (in CLAUDE.md + docs/archive/README.md): once a plan's release is tagged, its spec/plan move to `docs/archive/<version>/` with a one-line banner `> Historical: shipped in vX.Y.Z. Current behaviour: see <hub link>.`

- [ ] **Step 1: Write failing tests** (vitest, temp-dir fixtures):
  - references: a doc mentioning `packages/engine/src/nope.ts` → 1 finding with file:line. `npm run doesnotexist` → finding. An existing path and an existing script → no findings. A link `[x](guide/missing.md)` → finding. An anchor to a missing heading → finding. A line after the ignore comment → no finding. Files under `docs/archive/` aren't scanned.
  - docs-touched (git temp repo): a change to `packages/engine/src/a.ts` with no doc change → fail mentioning `engine`. The same change plus `CLAUDE.md` changed → pass. The same plus a commit trailer `Docs: unaffected — internal rename` → pass. Trailer without a reason → fail. Only `docs/**` changed → pass.
  - generate: a generator registry with one fake generator → `docs:check` passes after gen, fails after hand-editing the output.
  - doc-map: a glob matching nothing → fail.
  - orphan: `docs/guide/a.md` that isn't linked from a hub → finding. Linked but not in the doc map → finding. Linked and mapped → no finding.
  - size-report: always exits 0. The table includes the delta column. In a git temp repo with 12 commits to an area's code after its doc's last edit, the doc appears in the staleness list with `12`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement (TypeScript run via `tsx`; add `tsx` devDep), write the docs (README hub, docs/README index, decision 0003, CLAUDE.md Docs section), and fix any real broken references the checker finds in existing docs.
- [ ] **Step 4:** Run `npm run docs:check` and `npm run check:fast`. Expected: PASS.
- [ ] **Step 5: Commit** `ci(docs): enforce doc references, generated docs and doc-touch rule` (it touches CLAUDE.md, so docs-touched is satisfied).

---

### Task 13: Diagnostics foundation — logs and crash reports (runs after Task 8, before Task 9)

Owner requirement: a proper crash-reporting system that lives in **one module and writes to one place**, so it's easy to iterate on later (spec §7.8).

**Files:**
- Create: `apps/desktop/src/diagnostics/{index.ts,paths.ts,logger.ts,crash-report.ts,capture.ts,sinks.ts,prune.ts}`, `apps/desktop/test/unit/diagnostics/*.test.ts`
- Modify: `apps/desktop/src/main/cli.ts` if it already exists, else leave the CLI wiring to Task 10 (see Interfaces), `docs/doc-map.json` + one short doc `docs/guide/diagnostics.md` (linked from a hub, mapped to the `desktop` area)

**Interfaces:**
- Produces (exported only from `apps/desktop/src/diagnostics/index.ts`):
  - `diagnosticsDir(): string`: `<base>/diagnostics`, where `<base>` is Electron's `app.getPath("userData")` in Electron, else `$XDG_STATE_HOME/video-app` (fallback `~/.local/state/video-app`) on Linux, `%LOCALAPPDATA%\video-app` on Windows, `~/Library/Application Support/video-app` on macOS. Overridable with env `VIDEO_APP_DIAGNOSTICS_DIR` (tests use this).
  - `type LogLevel = "debug"|"info"|"warn"|"error"`, `interface LogEvent { t: string /* ISO */; level: LogLevel; proc: "main"|"cli"|"host"|"worker"|"ui"; msg: string; data?: Record<string, unknown> }`
  - `initDiagnostics(o: { proc: "main"|"cli"; appVersion: string; keepSessions?: number /* default 20 */ }): Diagnostics`, called once per process. It creates `logs/` and `crashes/`, opens `logs/<ISO-timestamp>-<pid>.jsonl`, prunes old sessions, and installs capture (below).
  - `interface Diagnostics { log(level: LogLevel, msg: string, data?: Record<string, unknown>): void; ingest(e: LogEvent): void /* events forwarded from other processes */; recordOperation(op: { op: string; [k: string]: unknown }): void /* ring buffer of last 50, for crash context; M3 wires edit ops */; reportCrash(c: CrashInput): Promise<string /* report dir */>; addSink(s: DiagnosticsSink): void; listReports(): Promise<CrashSummary[]>; readReport(id: string): Promise<CrashReport>; flush(): Promise<void> }`
  - `interface CrashInput { kind: "exception"|"rejection"|"renderer-gone"|"worker-error"|"child-process-gone"|"native"; proc: LogEvent["proc"]; message: string; stack?: string; details?: Record<string, unknown> }`
  - `interface CrashReport { formatVersion: 1; id: string /* <ISO>-<6 hex> */; time: string; appVersion: string; kind; proc; message; stack?; details?; env: { os: string; arch: string; node: string; electron?: string; chrome?: string; gpu?: unknown }; recentOperations: unknown[]; logTail: LogEvent[] /* last 200 events of this session */; nativeDump?: string /* relative path */ }`, written as `crashes/<id>/report.json` (pretty, stable key order).
  - `interface DiagnosticsSink { name: string; onCrash(r: CrashReport, dir: string): Promise<void> }`. The local folder is the built-in behaviour. Sinks are extra destinations. A sink that throws is logged as `warn` and never breaks crash reporting.
  - `redactPaths(text: string): string`: replaces the user's home dir with `~`. Sinks that send data off-machine must use it. (None ship in this task.)
- **Capture (installed by `initDiagnostics`):** `process.on("uncaughtException")` and `("unhandledRejection")` → `reportCrash` then exit code 70 for uncaught exceptions (after flush). In Electron main also: `crashReporter.start({ uploadToServer: false, compress: true })` with `app.setPath("crashDumps", <diagnostics>/crashes/native)` set **before** start; `app.on("render-process-gone")` and `("child-process-gone")` → `reportCrash` (with any new `.dmp` in crashes/native attached as `nativeDump`).
- **For Task 9 (render host), recorded here so the interface exists:** an IPC channel name constant `DIAGNOSTICS_CHANNEL = "diagnostics:event"`. The host page and worker forward `LogEvent`s and `CrashInput`s (`{type:"log"|"crash", payload}`) to main, which calls `ingest`/`reportCrash`. Task 9 wires the senders.
- **For Task 10 (CLI):** the CLI calls `initDiagnostics({ proc: "cli", … })` and adds the command `diagnostics list | show <id> | path [--json]`. Task 10 implements the command on top of `listReports`/`readReport`/`diagnosticsDir`, and its docs generator documents it.
- `appVersion` comes from `git describe --tags --abbrev=0` at build time (injected by `build.mjs` as a define). Fallback `0.0.0-dev`.

- [ ] **Step 1: Write failing tests** (Node-only unit tests; Electron-specific capture is a thin wrapper, tested in Task 9's integration tests). Use `VIDEO_APP_DIAGNOSTICS_DIR` pointing at a temp dir:
  - `initDiagnostics` creates `logs/` + `crashes/` and one session log. `log("info","hi",{a:1})` → after `flush()` the file has one JSON line with `level:"info"`, `proc:"cli"`, `msg:"hi"`, `data.a===1` and an ISO `t`.
  - `ingest` of a worker event keeps `proc:"worker"`.
  - With 25 existing session files and `keepSessions: 20`, init leaves the newest 20 (by name order) plus the new one.
  - `reportCrash({kind:"exception",proc:"cli",message:"boom",stack:"Error: boom\n at x"})` writes `crashes/<id>/report.json` with `formatVersion:1`, the message, `env.os`, `logTail` containing earlier log lines, and `recentOperations` from `recordOperation` (capped at 50: record 60, expect the last 50).
  - `listReports()` returns summaries newest-first. `readReport(id)` round-trips. `readReport("nope")` rejects with `/not found/`.
  - A sink that throws → the report is still written and a `warn` line names the sink. A sink that succeeds receives the same report object.
  - `redactPaths("/home/deck/x and /home/deck/y")` with HOME=/home/deck → `"~/x and ~/y"`.
  - Capture: spawn a child Node process (via `tsx`) that calls `initDiagnostics` then throws. It exits with code 70, and a crash report with `kind:"exception"` exists. Same for an unhandled rejection (`kind:"rejection"`).
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement. Writes are append-only and synchronous for crash paths (so they land before exit), async-buffered for normal logs, and `flush()` drains them.
- [ ] **Step 4:** Run the tests and `npm run check:fast`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(desktop): diagnostics module for logs and crash reports`.

## Done means

- `npm run check` is green.
- An agent can run `npm run cli -- export examples/hello-short --out hello.mp4` and get a correct 15 s vertical MP4.
- Any crash in the CLI or render host leaves a report in the diagnostics folder, viewable with `npm run cli -- diagnostics list`.
- A broken component, endless loop, missing font or bad project file each produce a clear problem without taking anything else down.
- The owner has watched the exported example video.
