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

## Addendum (2026-12-02): option A, the track grammar, replaces the compass

Status: accepted by the owner in round 4 of the dock prototype ("100% love it"). Source: `spikes/dock-option-a/`. Design: `docs/superpowers/specs/2026-12-02-drag-and-dock-design.md`. A fresh critique (`docs/superpowers/spikes/2026-12-01-drag-critique/`) found that the compass model still made the user aim at a lifted layout that no longer matched the screen.

**What stays from the decision above:**
- approach C: Dockview behind the `layout` module, every change computed by us in a pure tree;
- no hidden pixel zones;
- our own overlay;
- a neutral home;
- drop applies exactly what was drawn;
- the slide on drop;
- every drag result also exists as a menu choice (0005).

**What changes:**
- **Targets are on the current layout, and nothing moves during a drag.** The "lifted" layout and the compass are gone.
- **Seams and the left, right and bottom dock edges are the split targets.** They show as faint ticked tracks at pick-up. The hovered track brightens and gets caps at the ends of its reach. A solid accent bar marks the selected panels, and the slot grows out of the bar. Sliding along a seam widens the selection like selecting text.
- **Dashed means only "stays".** A solid hairline marks each neighbour's new edge.
- **Tab strips are the tab targets.** A chip slides into the real strip at the drop index.
- **Minimum sizes.** A drop that would leave a panel below its minimum size is not offered. The minimum is a panel-registry field, 60 px by default.
- **The Quiet look:** 4 px gutters, text tabs with an underline, and an accent underline only on the focused group's active tab.
- **Preview and apply still share one function,** now through pure geometry: the drawn slot is `layoutRects(plan)` and the drop loads `toSerialized(plan)`. The hidden Dockview twins are removed. An integration property test holds the two within 2 px.
- **The keyboard path is the tab menu and Move panel…,** listing the same planner's drops ("Under Preview and Inspector"). A unit test proves the drag and the menu reach the same set.

**Lessons from the prototype rounds:**
1. Show targets where they are, not on a hypothetical layout; the user aims at what they see.
2. A bar without its slot touching it reads as a bug: a candidate the reflow carries off its seam is not offered at all.
3. "Stays" needs its own mark (dashed), or a no-op looks like a broken drop.
4. Bands must be cut out of tab strips, or sliding along the tabs lights slivers.

**Consequences:**
- `regions.ts`, the compass icons and today's `tree.ts` span logic are deleted.
- Swapping the docking library now means rewriting the adapter and the two converters in `dock-tree.ts`.

**As built (2026-12-02, the drag-and-dock branch):** the addendum holds. Details settled during the build:
- The dock's top edge is no target for the drag or the menus (the tab strips sit on it), and the panel's own strip is home, so neither path can reorder tabs inside their own group (issue #87).
- The keyboard path lists exactly the drag's reach: one pure enumeration (`layout/targets.ts`) built from the planner's own functions, held equal to the real drag machine by a property test over Edit, Compact and 100 random layouts.
- The slot keeps a 2 px accent edge on its seam side: the owner ruled it a functional indicator, not a decorative stripe. Every drag mark has its own theme-able token.
- The Live Checks and Output tab badges were dropped (owner's final call): the status bar is the one always-visible place for both counts, and clicking a count opens its panel. `tabBadge` stays in the extension API for plugins.
