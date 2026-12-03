/* Our own check of a saved layout before it reaches Dockview's `fromJSON`, whose check is shallow
   (and which clears the layout when it fails). A layout from settings, a user preset or a file is
   only trusted when this returns true. */
import type { SerializedLayout } from "./dock-tree.js";

const isObj = (x: unknown): x is Record<string, unknown> =>
  typeof x === "object" && x !== null && !Array.isArray(x);
const isNum = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
const isSize = (x: unknown): boolean => x === undefined || (isNum(x) && x >= 0);

/** Walks one grid node; collects every view id into `seen`. False on any structural fault. */
function node(n: unknown, isRoot: boolean, seen: string[]): boolean {
  if (!isObj(n) || !isSize(n.size)) return false;
  if (n.visible !== undefined && typeof n.visible !== "boolean") return false;
  if (n.type === "leaf") {
    const d = n.data;
    if (!isObj(d) || typeof d.id !== "string" || !Array.isArray(d.views)) return false;
    if (d.views.length === 0 || !d.views.every((v) => typeof v === "string")) return false;
    if (d.activeView !== undefined && !d.views.includes(d.activeView as string)) return false;
    seen.push(...(d.views as string[]));
    return true;
  }
  if (n.type !== "branch" || !Array.isArray(n.data)) return false;
  // Orientation alternates with depth (it is not stored per node). Only the root may hold a
  // single child (one group fills the window); any other branch needs two or more.
  if (n.data.length < (isRoot ? 1 : 2)) return false;
  return n.data.every((c) => node(c, false, seen));
}

export function validateLayout(x: unknown, knownPanels: string[]): x is SerializedLayout {
  if (!isObj(x) || !isObj(x.grid) || !isObj(x.panels)) return false;
  const g = x.grid;
  if (!isNum(g.width) || !isNum(g.height) || g.width < 0 || g.height < 0) return false;
  if (g.orientation !== "HORIZONTAL" && g.orientation !== "VERTICAL") return false;
  for (const k of ["floatingGroups", "popoutGroups"] as const) {
    const v = x[k];
    if (v !== undefined && (!Array.isArray(v) || v.length > 0)) return false;
  }
  if (x.edgeGroups !== undefined) return false;
  if (x.activeGroup !== undefined && typeof x.activeGroup !== "string") return false;
  const views: string[] = [];
  if (!isObj(g.root) || g.root.type !== "branch" || !node(g.root, true, views)) return false;

  const known = new Set(knownPanels);
  if (new Set(views).size !== views.length) return false;
  if (!views.every((v) => known.has(v))) return false;
  const entries = Object.entries(x.panels);
  if (entries.length !== views.length) return false;
  return entries.every(
    ([id, p]) =>
      views.includes(id) &&
      isObj(p) &&
      p.id === id &&
      (p.contentComponent === undefined || p.contentComponent === id) &&
      (p.title === undefined || typeof p.title === "string"),
  );
}

/** Panel ids that were renamed, old to new. A layout saved under an old id still has to load. */
const RENAMED: Readonly<Record<string, { id: string; oldTitle: string; title: string }>> = {
  problems: { id: "checks", oldTitle: "Problems", title: "Live Checks" },
};

/** A copy of a saved layout with renamed panel ids (and their untouched default titles) brought
    up to date, so a layout saved before a rename still passes `validateLayout`. Anything that is
    not a layout comes back as it is. Run it before `validateLayout`, never after. */
export function migrateLayout(x: unknown): unknown {
  if (!isObj(x) || !isObj(x.grid) || !isObj(x.panels)) return x;
  const walk = (n: unknown): unknown => {
    if (!isObj(n)) return n;
    if (Array.isArray(n.data)) return { ...n, data: n.data.map(walk) };
    const d = n.data;
    if (!isObj(d) || !Array.isArray(d.views)) return n;
    const id = (v: unknown) => (typeof v === "string" ? (RENAMED[v]?.id ?? v) : v);
    return {
      ...n,
      data: {
        ...d,
        views: d.views.map(id),
        ...(d.activeView !== undefined ? { activeView: id(d.activeView) } : {}),
      },
    };
  };
  const panels: Record<string, unknown> = {};
  for (const [key, p] of Object.entries(x.panels)) {
    const to = RENAMED[key];
    if (!to) {
      panels[key] = p;
      continue;
    }
    const old = isObj(p) ? p : {};
    panels[to.id] = {
      ...old,
      id: to.id,
      ...(old.contentComponent !== undefined ? { contentComponent: to.id } : {}),
      ...(old.title === to.oldTitle ? { title: to.title } : {}),
    };
  }
  return { ...x, grid: { ...x.grid, root: walk(x.grid.root) }, panels };
}
