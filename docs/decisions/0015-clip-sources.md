# 0015: Clip sources: what a clip's content is, on paper

Status: accepted (owner, 2026-12-06; proposed the same day, plan Task 46, release 6). Docs only; no code yet. Gate: approved before Task 31 (Inspector) and the MCP tool design (#210); the owner's answers to the open questions are below.

## Context
CLAUDE.md names a "clip source interface" as the extension point for new kinds of clip content (footage, AI-made clips, nesting), but nothing said what it is. Today every visual clip is a component clip: `resolveFrame` (`packages/engine/src/resolve.ts`) looks up `clip.component`, resolves its props, and `renderFrame` calls the component's synchronous `draw`; bounds come from `ComponentDef.bounds` (ADR 0010); the render worker loads every declared asset before a job (`apps/desktop/src/worker/render-worker.ts`), and validation finds asset ids through `assetUses` (`packages/project/src/asset-uses.ts`). The Inspector (Task 31) and the MCP tools (#210) are about to be built against clips, and each would otherwise ask the component directly, which makes a second source a rewrite of both.

## Decision
- **A clip's content comes from its source, chosen by `type`.** A visual clip gains an optional `type`; absent means `"component"`, so every clip today is a component clip and stays one. A source registers by `type` in a registry in the engine, built like the modifier registry (ADR 0010): `resolveFrame`, `renderFrame` and `validateProject` take it, defaulting to the built-ins. An unknown `type` is an `unknown-clip-type` error naming it, drawn as a placeholder, as an unknown component is.
- **The engine owns what every clip shares; the source owns only its content.** Shared, the same for every source: `id`, `from`, `duration`, `enabled`, `name`, `label`, `group`, `transform`, `modifiers`, and the time mapping. A source never sees project frames for drawing; it gets content time.
- **Time mapping is the engine's, one formula** (ADR 0014): `clipFrame = frame - from + offset`, `clipDuration = contentLength ?? offset + duration`, `seed ?? id`. A later rate extends this formula in the engine (`Math.floor((frame - from) * rate) + offset`), never per source, so split, trim and speed behave the same for every kind of clip.
- **The interface** (on paper; names may change in the code, the split may not):

  | Member | Runs | What |
  |---|---|---|
  | `type` | | The discriminator, e.g. `"component"`, later `"nest"`, `"video"` |
  | `fields` | anywhere | The clip's own members (for a component clip: `component`, `props`) as schema plus `about` text with units, held to the same `aboutProblems` checks as operations (ax.md) |
  | `resolve(clip, contentTime)` | anywhere, pure, sync | What to draw at that content frame (for components: the resolved props) |
  | `prepare?(clip, frame, assets)` | render worker only, async | Optional. Runs before the frame is drawn; returns a value handed to that frame's `draw` (a decoded video frame). Same watchdog and error handling as `draw`: a throw, a timeout or a rejected promise is a clip error with a placeholder. The value may depend only on (clip, frame, assets); any state kept across frames is a cache, never something that changes a frame. Component clips have none: `draw` stays synchronous |
  | `draw` | render worker, sync | Draws the content, as today |
  | `bounds?(clip, env)` | render worker | The content box in the clip's local units before its transform (ADR 0010's contract); `null` or absent means unknown, and the Preview shows the compact gizmo (Task 35). Component clips delegate to `ComponentDef.bounds` |
  | `assets(clip)` | anywhere, pure, sync | Which asset ids the clip needs over which content frames: `[{ asset, from?, to? }]`, absent ends meaning the whole clip. The engine maps the ranges to project frames with the same formula. Read by validation (unknown or wrong-kind asset), `removeAsset`, the export's checks and preloading. Component clips answer with `assetUses` over their props, over the whole clip |
  | `inspector(clip)` | anywhere, pure, sync | The content sections the Inspector shows, as data (below) |

- **The Inspector asks the source, not the component.** Task 31 builds the shared sections (Clip, Transform; Modifiers in Task 32) from the shared members, and gets the content sections from one engine function, `clipContentSections(clip, registries)`, which today has one case, the component source. It returns data: `[{ id, title, fields: [{ path, def }] }]`, where `def` is an ordinary `PropDef` with its `PropMeta` (title, unit, description) and `path` is where `editValue` (Task 33) writes. For a component clip that is one section titled by the component, one field per prop. The Inspector never calls `getComponent` or reads `clip.component` itself. That function is the first piece of the registry; the registry itself is built when the second source is.
- **Anything an agent needs from a plugin is manifest data or pure code that runs without the window.** `type`, `fields` with their `about`, `resolve`, `assets` and `inspector` must run in Node (the CLI, validation, the MCP server) with no DOM, canvas or worker. Only `prepare`, `draw` and `bounds` are worker-only; agents see their results by rendering (`kinetic render-frame`), as for components today. A plugin clip source arrives with the plugin format (ADR 0007's conditions), not before.
- **Component clips stay the only implementation.** Nothing in the code changes now; the format gets `type` (and a format bump: an older app would draw a new kind as a broken component clip) when the first second source ships. A v3 file holding a `type` member as an unknown member has it moved aside on that upgrade (`v3_type`, with a `renamed-v3-key` warning), as ADR 0014's upgrade did.
- **Nest is a future clip source; `group` is not nesting.** A Nest clip holds clips and draws them through the engine's own resolve and draw, at its content time; its commands are Nest Clips, Open Nest and Unnest. `group` keeps its meaning, select and move together (Task 37). Nest brings ADR 0010's layer slots by nesting depth with it.
- **Audio clips are not a clip source.** They live on audio tracks and are mixed, not drawn (`audibleAudioClips`); this interface is for visual content. They share the time mapping (`offset`, later a rate) through the same engine code. CLAUDE.md's row that named them a clip source is corrected.

## Consequences
- Task 31 and #210 have one place to ask about a clip's content, so a second source adds a registry entry and leaves the Inspector and the MCP tools alone.
- Asset needs per frame range make preloading and the export's checks per clip; today's "load every declared asset" stays correct, just coarser, until a source needs ranges (footage).
- Writing `fields`, `about` and `assets` as pure code costs each source a little up front, so that agents can work with a clip kind without opening the app.
- The registry, the `type` member and the format bump are deferred: until a second source exists they would be untested code.

## Owner decisions (2026-12-06, Window 3 look page, D1–D3)
1. **Audio clips (D1 = A):** audio stays its own track kind, not a clip source. Nothing migrates; audio has no picture, so most of the interface would not apply. They share the engine's time mapping, as above.
2. **Nest storage (D2 = C):** decided when Nest is planned. The ADR leaves room for either answer (the clips inside the Nest clip, or a named composition several Nests point to).
3. **Before plugins (D3 = A):** no. Only Kinetic's own clip sources until the plugin format exists, so the interface stays free to change while it is new. A project brings components from its folder, not clip sources.

The questions as they were asked:

1. **Audio clips:** confirm they stay their own track kind and not a clip source (CLAUDE.md said "component clips and audio clips are the first two").
2. **Nest storage:** are a Nest's clips stored inside the clip, or as a named composition in the project that several Nest clips can point to (reuse, like a precomp)? Only matters when Nest is planned.
3. **Before plugins:** should a project be able to bring its own clip source from its folder (as it brings components) before the plugin format exists, or do new sources come only from Kinetic until then?
