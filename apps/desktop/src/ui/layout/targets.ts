/* Every drop the planner can make for a panel, for the keyboard path (design §6): the tab menu's
   and Move panel…'s two-step chooser. Pure: no DOM, no Dockview.

   The list is the drag's own reach, enumerated: the same lines (every seam but the dock's top
   edge, `dropLines`), the same entry segments (those with a drop, `openSegments`), every slide
   from each entry to each other open segment, on either side of the seam, picked by the same
   function the drag picks with (`pickOnSeam`), and every slot of every group's strip (its own:
   a reorder). So the drag and the menus reach the same set of layouts (a unit test drives the
   drag machine to prove it).

   Step one names a place: "In This Group…" when the panel's group has another tab, "Tab with
   <panels>…" for each other group, "Next to <panels>…" for each group holding another panel.
   Step two lists the drops there: a group's tab slots ("First Tab", "After <tab>"), or every
   split that wraps the panel's group, narrowest first, with results already listed (same
   shape) left out. */
import { t, type UiText, userText } from "../../shared/strings/index.js";
import { type DockTree, groupOf, leavesOf, type MinOf, type Rect, shape } from "./dock-tree.js";
import { freshId } from "./drag.js";
import { listText, menuLabel } from "./drop-words.js";
import {
  type Cand,
  type Drop,
  dropLines,
  newSel,
  nextSel,
  openSegments,
  type PlanResult,
  pickOnSeam,
  planSplit,
  planTab,
} from "./seams.js";

/** A drop with its words and the groups it is placed by: the wrapped groups of a split, the
    target group of a tab drop. */
export interface DropTarget {
  drop: Drop;
  /** the menu's words (`menuLabel`) */
  label: UiText<"menu">;
  groups: string[];
  /** the planned tree's shape (`shape`): two drops with one shape make the same layout */
  shape: string;
}

/** A step-one entry and its step-two list (empty: nothing can be made there). */
export interface MoveStep {
  /** a stable key: the kind and the group */
  id: string;
  /** the step-one entry's words, "Tab with Preview…" */
  label: UiText<"menu">;
  /** the step-two menu's name: "Move Timeline to a Tab with Preview" */
  chooser: UiText<"aria">;
  /** "tab": a group's slots; "next": the splits beside a group */
  kind: "tab" | "next";
  /** the group the entry names */
  target: string;
  items: DropTarget[];
}

export interface TargetDeps {
  area: Rect;
  gap: number;
  minOf: MinOf;
  titleOf: (panelId: string) => string;
}

/** The order of sides in a step-two list, among drops wrapping as many groups. */
const SIDE_ORDER = ["top", "bottom", "left", "right"] as const;

/** Every drop the drag can make for `pid` from `tree`: each distinct split (one per layout and
    wrapped groups), then every tab slot of every group, in strip order (in the panel's own group
    a reorder, without the place it is in now). */
export function dropTargets(tree: DockTree, pid: string, deps: TargetDeps): DropTarget[] {
  const home = groupOf(tree, pid);
  if (!home) return [];
  const { area, gap, minOf, titleOf } = deps;
  const nid = freshId(tree);
  const cache = new Map<Cand, PlanResult>();
  const ev = (c: Cand): PlanResult => {
    let r = cache.get(c);
    if (!r) {
      r = planSplit(tree, pid, c, nid, area, gap, minOf);
      cache.set(c, r);
    }
    return r;
  };
  const out: DropTarget[] = [];
  const seen = new Set<string>();
  const lone = leavesOf(tree).find((l) => l.id === home.id && l.tabs.length === 1)?.id;
  for (const L of dropLines(tree, area, gap)) {
    const open = openSegments(L, ev);
    for (let a = 0; a < open.length; a++) {
      if (!open[a]) continue;
      for (let s = 0; s < open.length; s++) {
        if (!open[s]) continue;
        for (const side of [1, -1] as const) {
          const p = pickOnSeam(L, nextSel(newSel(a, side), s), ev);
          if (p.at !== "split") continue;
          const groups = p.c.W.filter((id) => id !== lone);
          const sh = shape(p.plan);
          const key = `${sh}|${[...groups].sort().join(",")}`;
          if (seen.has(key)) continue;
          seen.add(key);
          const drop: Drop = { k: "split", plan: p.plan, newId: p.newId, cand: p.c };
          out.push({ drop, label: menuLabel(tree, pid, drop, titleOf), groups, shape: sh });
        }
      }
    }
  }
  for (const g of leavesOf(tree)) {
    // the index counts the tabs without the panel
    const n = g.tabs.filter((p) => p !== pid).length;
    for (let index = 0; index <= n; index++) {
      const plan = planTab(tree, pid, g.id, index);
      if (!plan) continue;
      const drop: Drop = { k: "tab", group: g.id, index };
      out.push({
        drop,
        label: menuLabel(tree, pid, drop, titleOf),
        groups: [g.id],
        shape: shape(plan),
      });
    }
  }
  return out;
}

/** Narrowest first (fewest groups wrapped), then above, under, left, right. */
function byWidth(x: DropTarget, y: DropTarget): number {
  const side = (t: DropTarget) => (t.drop.k === "split" ? SIDE_ORDER.indexOf(t.drop.cand.side) : 0);
  return x.groups.length - y.groups.length || side(x) - side(y);
}

/** Drops whose layout an earlier one in the list already makes are left out. */
function uniqueShapes(list: DropTarget[]): DropTarget[] {
  const seen = new Set<string>();
  return list.filter((t) => !seen.has(t.shape) && !!seen.add(t.shape));
}

/** The chooser's two steps for `pid`: "In This Group…" when its group has another tab (a
    reorder), a "Tab with …" entry per other group (its slots), then a "Next to …" entry per
    group holding another panel (the splits that wrap it). Both name a group by its tabs, so step
    two never names a panel the user didn't pick: a group is one place, named once. */
export function moveSteps(tree: DockTree, pid: string, deps: TargetDeps): MoveStep[] {
  const home = groupOf(tree, pid);
  if (!home) return [];
  const all = dropTargets(tree, pid, deps);
  const { titleOf } = deps;
  const names = (tabs: string[]) => userText(listText(tabs.filter((p) => p !== pid).map(titleOf)));
  const panel = userText(titleOf(pid));
  const steps: MoveStep[] = [];
  const slots = (gid: string) => all.filter((t) => t.drop.k === "tab" && t.drop.group === gid);
  // a reorder: only a group of two or more tabs has another place for the panel
  if (home.tabs.length > 1)
    steps.push({
      id: `tab:${home.id}`,
      label: t("layout.move.inGroup"),
      chooser: t("layout.chooser.inGroup", { panel }),
      kind: "tab",
      target: home.id,
      items: slots(home.id),
    });
  for (const g of leavesOf(tree)) {
    if (g.id === home.id) continue;
    steps.push({
      id: `tab:${g.id}`,
      label: t("layout.move.tabWith", { panels: names(g.tabs) }),
      chooser: t("layout.chooser.tabWith", { panel, panels: names(g.tabs) }),
      kind: "tab",
      target: g.id,
      items: slots(g.id),
    });
  }
  const splits = all.filter((t) => t.drop.k === "split");
  for (const g of leavesOf(tree)) {
    if (!g.tabs.some((p) => p !== pid)) continue;
    steps.push({
      id: `next:${g.id}`,
      label: t("layout.move.nextTo", { panels: names(g.tabs) }),
      chooser: t("layout.chooser.nextTo", { panel, panels: names(g.tabs) }),
      kind: "next",
      target: g.id,
      items: uniqueShapes(splits.filter((t) => t.groups.includes(g.id)).sort(byWidth)),
    });
  }
  return steps;
}

/** Move tab left / right (#87): group `gid`'s shown tab one place left (-1) or right (+1), as a
    reorder drop (its index counts the tabs without it, as `planTab`'s does). Null at the strip's
    end, for a lone tab, or when `gid` is not in the tree. */
export function shownTabStep(
  tree: DockTree,
  gid: string,
  dir: -1 | 1,
): { panelId: string; drop: Drop } | null {
  const g = leavesOf(tree).find((l) => l.id === gid);
  if (!g) return null;
  const to = g.tabs.indexOf(g.active) + dir;
  if (to < 0 || to >= g.tabs.length || g.tabs.length < 2) return null;
  return { panelId: g.active, drop: { k: "tab", group: gid, index: to } };
}
