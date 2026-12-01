/* The built-in layouts, as Dockview's serialized format so they go through the same
   validate → fromJSON path as a saved layout. Pure: sizes come from the dock's size.
   Edit:    Live Checks | Preview | Inspector on top, Timeline full width below (the default).
   Focus:   Preview alone.
   Compact: Live Checks and Inspector stacked as tabs left of Preview, Timeline below (1280×800). */
import { removePanel, type SerializedLayout } from "./tree.js";

export const BUILT_IN_PRESETS = ["Edit", "Focus", "Compact"] as const;
export type BuiltInPreset = (typeof BUILT_IN_PRESETS)[number];
export const isBuiltInPreset = (name: string): name is BuiltInPreset =>
  (BUILT_IN_PRESETS as readonly string[]).includes(name);

type Leaf = {
  type: "leaf";
  data: { views: string[]; activeView: string; id: string };
  size: number;
};
type Branch = { type: "branch"; data: (Leaf | Branch)[]; size: number };

const leaf = (id: string, views: string[], size: number): Leaf => ({
  type: "leaf",
  data: { views, activeView: views[0] as string, id },
  size,
});

/** Shares of the dock, chosen so Preview gets the most room. */
const EDIT = { left: 0.2, right: 0.24, bottom: 0.3 };
const COMPACT = { left: 0.3, bottom: 0.32 };

function build(name: BuiltInPreset, w: number, h: number): Omit<SerializedLayout, "panels"> {
  if (name === "Focus") {
    return {
      grid: {
        root: { type: "branch", data: [leaf("1", ["preview"], w)], size: h },
        width: w,
        height: h,
        orientation: "HORIZONTAL",
      },
      activeGroup: "1",
    } as unknown as Omit<SerializedLayout, "panels">;
  }
  const top: Branch =
    name === "Edit"
      ? {
          type: "branch",
          data: [
            leaf("2", ["checks"], w * EDIT.left),
            leaf("1", ["preview"], w * (1 - EDIT.left - EDIT.right)),
            leaf("3", ["inspector"], w * EDIT.right),
          ],
          size: h * (1 - EDIT.bottom),
        }
      : {
          type: "branch",
          data: [
            leaf("2", ["checks", "inspector"], w * COMPACT.left),
            leaf("1", ["preview"], w * (1 - COMPACT.left)),
          ],
          size: h * (1 - COMPACT.bottom),
        };
  const bottom = leaf("4", ["timeline"], h * (name === "Edit" ? EDIT.bottom : COMPACT.bottom));
  return {
    grid: {
      root: { type: "branch", data: [top, bottom], size: w },
      width: w,
      height: h,
      orientation: "VERTICAL",
    },
    activeGroup: "1",
  } as unknown as Omit<SerializedLayout, "panels">;
}

function viewsOf(n: Leaf | Branch): string[] {
  return n.type === "leaf" ? n.data.views : n.data.flatMap(viewsOf);
}

/** The built-in preset `name` for a dock of `size`, holding only panels in `known`
    (missing ones are taken out and the tree tidied). Null for an unknown name, or when
    none of its panels are known. */
export function presetLayout(
  name: string,
  size: { width: number; height: number },
  known: string[],
  title: (id: string) => string,
): SerializedLayout | null {
  if (!isBuiltInPreset(name)) return null;
  const base = build(name, Math.round(size.width), Math.round(size.height));
  const ids = viewsOf(base.grid.root as unknown as Branch);
  let j: SerializedLayout = {
    ...base,
    panels: Object.fromEntries(
      ids.map((id) => [id, { id, contentComponent: id, title: title(id) }]),
    ),
  } as SerializedLayout;
  for (const id of ids) if (!known.includes(id)) j = removePanel(j, id);
  if (Object.keys(j.panels).length === 0) return null;
  return j;
}
