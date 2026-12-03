# 0010: Modifiers, and component bounds

Status: accepted (2026-12-03).

## Context
M3 adds effects that apply to any clip, whatever its component: a drop shadow and a blur first (M3 ships two, spec §15 item 7), more later. The Inspector lists them per clip with on/off, reorder and "Add modifier" (spec §7), and agents add them by type. The component registry does not fit: a component draws a clip's content, while a modifier changes how any component's drawing lands on the frame. Folding effects into each component (a `shadow` prop everywhere) would repeat one concern in every component and leave project components without it.

The Preview handles (spec §9) need each clip's content box, which only the component knows.

## Decision
- **A modifier registry** in the engine (`packages/engine/src/modifiers/`). `defineModifier({ type, props, apply(ctx, props, drawClip) })`: `props` are ordinary `p.*()` definitions (so they validate, keyframe, resolve and generate docs exactly like component props), and `apply` sets canvas state on the clip's context and calls `drawClip()`. `BUILTIN_MODIFIERS`, `getModifier(type)` and `modifierTypes()` are the one list; validation (`packages/project`), `resolveFrame`, `renderFrame` and the generated components doc all read it.
- **Format:** a clip's `modifiers: [{ id, type, enabled?, props }]` (format v2). An unknown type is an `unknown-modifier` error naming it; modifier props are checked like component props. `resolveFrame` leaves out disabled and unknown modifiers and resolves the rest for the frame; `DrawItem.modifiers` carries them in order.
- **Order:** the list applies in order, the first wrapping the rest, each in its own save/restore so nothing outlives the clip.
- **How they draw:** Shadow sets `shadowColor`/`shadowBlur`/`shadowOffsetX`/`shadowOffsetY`; Blur adds `blur(px)` to `ctx.filter` (composing with an outer filter). Both act on every drawing call the clip makes, in frame pixels.
- **Built-ins only for now.** Project code cannot define modifiers yet (`kinetic` exports no `defineModifier`); the registry is a plain map, so opening it to project or extension code later is adding a source, not a redesign.
- **Bounds:** `ComponentDef.bounds?(props, env)` returns the content box `{ x, y, width, height }` in the clip's local units before its transform. `env` gives the frame size, fonts and `measureText`, because most boxes depend on the frame size and text boxes need measuring (the plan's `bounds(props)` could not express either). Every built-in declares one. `clipBounds` runs it sandboxed and turns a throw or a non-finite box into `null`. The render worker measures each drawn clip's bounds right after drawing it (inside the clip's watchdog window) and sends them with the frame (`frame` and `bitmap` messages, `ClipBoundsMap`), so the Preview gets boxes that match the pixels it shows.

## Consequences
- A new effect is one file plus one row in `registry.ts`; nothing else changes (CLAUDE.md, How to add one).
- State-based effects are cheap (no extra canvas) but apply per drawing call: a component that draws overlapping shapes gets a shadow per shape, and a second Shadow in the list replaces the first rather than stacking. Real layer compositing (draw the clip into its own layer, then apply effects to the layer, so effects stack and order matters visually) is the redo-better candidate if that shows up; `apply`'s signature already allows it.
- Shadow blur and offset are in frame pixels, so they do not scale or rotate with the clip's transform.
- Text bounds from `actualBoundingBox*` can be a few pixels loose on curved glyphs (Chromium takes them from the outlines' control points); handles may sit slightly outside the ink.
- In Chromium, a clip drawn after a blurred shadow of a path can get a faint, part-transparent row along its bottom edge (it happens with `ctx.shadow*` set by a component as well). The goldens avoid it; it is a known issue to look at again if it shows in the Preview.
