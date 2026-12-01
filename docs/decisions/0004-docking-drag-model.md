# 0004: Docking approach C and the drag model

Status: accepted (2026-12-01). Spike notes: `docs/superpowers/spikes/2026-11-30-docking-approach-c.md`.

## Context
Dragging panels in the first docking attempt hit hidden pixel zones and surprising drops. The owner was unhappy with it. Three approaches were weighed; the spike built the third.

## Decision
- **Approach C:** keep Dockview for rendering and tabs, but put all library calls behind our `layout` module, and compute every layout change ourselves in a pure tree (`tree.ts`, `regions.ts`).
- **Drag model (owner approved):**
  - no hidden pixel zones: everything you can drop on is drawn;
  - our own overlay: a contextual compass on the panel under the pointer plus edge regions;
  - a home spot: releasing on nothing slides the panel back;
  - measured previews: the outline shows the real resulting size, computed by the same function that applies the drop;
  - a short slide animation on drop.
- Every drag result also exists as a menu choice (see 0005).

## Lessons from five spike rounds
1. Library drop zones cannot be explained or previewed; draw our own.
2. Preview and apply must share one function or they drift apart.
3. Property tests on the tree found real bugs that hand-written cases missed.
4. Mid-drag changes (resize, layout events) must cancel the drag cleanly.
5. Text labels describing a drop were not enough; a visual preview is the open follow-up.

## Consequences
- Swapping the docking library means rewriting only the adapter.
- More code than using the library defaults, in exchange for predictable drags.
