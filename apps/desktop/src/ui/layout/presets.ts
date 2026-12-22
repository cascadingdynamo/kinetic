/* The built-in layouts, built as dock trees (dock-tree.ts) and serialised through the converters,
   so they load the way every other layout does. Pure: the tree holds fractions; sizes come from
   the dock's size when they are serialised.
   Edit:    Live Checks and Assets (tabs) | Preview | Inspector on top, Timeline full width below (the default).
   Focus:   Preview alone.
   Compact: Live Checks, Assets and Inspector stacked as tabs left of Preview, Timeline below (1280×800). */
import {
  type DockLeaf,
  type DockTree,
  type Floor,
  floorsFor,
  type MinOf,
  removePanel,
  type SerializedLayout,
  toSerialized,
} from "./dock-tree.js";

export const BUILT_IN_PRESETS = ["Edit", "Focus", "Compact"] as const;
export type BuiltInPreset = (typeof BUILT_IN_PRESETS)[number];
export const isBuiltInPreset = (name: string): name is BuiltInPreset =>
  (BUILT_IN_PRESETS as readonly string[]).includes(name);

const leaf = (id: string, tabs: string[]): DockLeaf => ({
  t: "leaf",
  id,
  tabs,
  active: tabs[0] as string,
});

/** Shares of the dock, chosen so Preview gets the most room. */
const EDIT = { left: 0.2, right: 0.24, bottom: 0.3 };
const COMPACT = { left: 0.3, bottom: 0.32 };

function build(name: BuiltInPreset): DockTree {
  if (name === "Focus") return leaf("1", ["preview"]);
  const top: DockTree =
    name === "Edit"
      ? {
          t: "split",
          dir: "row",
          kids: [leaf("2", ["checks", "assets"]), leaf("1", ["preview"]), leaf("3", ["inspector"])],
          sizes: [EDIT.left, 1 - EDIT.left - EDIT.right, EDIT.right],
        }
      : {
          t: "split",
          dir: "row",
          kids: [leaf("2", ["checks", "assets", "inspector"]), leaf("1", ["preview"])],
          sizes: [COMPACT.left, 1 - COMPACT.left],
        };
  const bottom = name === "Edit" ? EDIT.bottom : COMPACT.bottom;
  return {
    t: "split",
    dir: "col",
    kids: [top, leaf("4", ["timeline"])],
    sizes: [1 - bottom, bottom],
  };
}

/** The built-in preset `name` as a tree holding only panels in `known` (missing ones are taken
    out and the tree tidied). Null for an unknown name, or when none of its panels are known. */
export function presetTree(name: string, known: readonly string[]): DockTree | null {
  if (!isBuiltInPreset(name)) return null;
  let t: DockTree | null = build(name);
  const ids = (n: DockTree): string[] => (n.t === "leaf" ? n.tabs : n.kids.flatMap(ids));
  for (const id of ids(t)) {
    if (!t || known.includes(id)) continue;
    t = removePanel(t, id).tree;
  }
  return t;
}

const NO_FLOOR = (): Floor => ({ width: 0, height: 0 });
/** The size a preset is written at when the dock has none yet: only the fractions matter then,
    and Dockview rescales them to the dock once it is laid out (never every size 0). */
const UNSIZED = { width: 1000, height: 1000 };

/** The built-in preset `name` as Dockview's JSON for a dock of `size` with gap `gap`, stamped
    with the floors `minOf` gives (none without it). Null as for `presetTree`. */
export function presetLayout(
  name: string,
  size: { width: number; height: number },
  known: readonly string[],
  title: (id: string) => string,
  gap = 0,
  minOf?: MinOf,
): SerializedLayout | null {
  const t = presetTree(name, known);
  if (!t) return null;
  const ids = (n: DockTree): string[] => (n.t === "leaf" ? n.tabs : n.kids.flatMap(ids));
  const panels = Object.fromEntries(
    ids(t).map((id) => [id, { id, contentComponent: id, title: title(id) }]),
  ) as SerializedLayout["panels"];
  const at = size.width >= 1 && size.height >= 1 ? size : UNSIZED;
  return toSerialized(t, at, gap, panels, minOf ? floorsFor(t, minOf, gap) : NO_FLOOR, "1");
}
