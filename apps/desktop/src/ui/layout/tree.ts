/* Pure edits on Dockview's serialized layout (`toJSON()` / `fromJSON()` format).
   Ported from the docking spike (spikes/docking-approach-c). No DOM, no Dockview runtime.

   Orientation rule: `grid.orientation` is the axis the ROOT's children are laid out on, and it
   alternates with depth. So a node's own orientation is never stored; it follows from its depth.
   Removing a panel must collapse single-child branches WITHOUT flipping any orientation: a lone
   branch child's children are spliced into the grandparent (same axis, two levels apart); at the
   root the lone branch is promoted and `grid.orientation` flips to match it. */
import type { DockviewApi } from "dockview-core";

export type SerializedLayout = ReturnType<DockviewApi["toJSON"]>;
export type Side = "left" | "right" | "top" | "bottom";
export type Scope = "panel" | "span";
/** Dockview's `Orientation` is a string enum; work with its plain string values. */
type Axis = "HORIZONTAL" | "VERTICAL";
const getAxis = (j: SerializedLayout): Axis => j.grid.orientation as `${typeof j.grid.orientation}`;
const setAxis = (j: SerializedLayout, a: Axis): void => {
  j.grid.orientation = a as SerializedLayout["grid"]["orientation"];
};

type LeafData = { views: string[]; activeView?: string; id: string };
type LeafNode = { type: "leaf"; data: LeafData; size?: number };
type BranchNode = { type: "branch"; data: Node[]; size?: number };
type Node = LeafNode | BranchNode;

const AXIS: Record<Side, Axis> = {
  left: "HORIZONTAL",
  right: "HORIZONTAL",
  top: "VERTICAL",
  bottom: "VERTICAL",
};
const flip = (o: Axis): Axis => (o === "VERTICAL" ? "HORIZONTAL" : "VERTICAL");
const before = (s: Side): boolean => s === "left" || s === "top";
const sizeOf = (n: Node): number => n.size ?? 0;
const total = (ns: Node[]): number => ns.reduce((a, n) => a + sizeOf(n), 0);

const rootOf = (j: SerializedLayout): BranchNode => j.grid.root as unknown as BranchNode;
const setRoot = (j: SerializedLayout, n: BranchNode): void => {
  j.grid.root = n as unknown as SerializedLayout["grid"]["root"];
};
const clone = (j: SerializedLayout): SerializedLayout => structuredClone(j);

/** Orientation of the children of the node at `depth` (root = 0). */
function orientAt(j: SerializedLayout, depth: number): Axis {
  return depth % 2 === 0 ? getAxis(j) : flip(getAxis(j));
}

/** Path from the root to the leaf holding group `groupId`, or null. */
function pathTo(node: Node, groupId: string, path: Node[] = []): Node[] | null {
  if (node.type === "leaf") return node.data.id === groupId ? [...path, node] : null;
  for (const c of node.data) {
    const p = pathTo(c, groupId, [...path, node]);
    if (p) return p;
  }
  return null;
}

function pathToNode(node: Node, target: Node, path: Node[] = []): Node[] | null {
  if (node === target) return [...path, node];
  if (node.type === "branch")
    for (const c of node.data) {
      const p = pathToNode(c, target, [...path, node]);
      if (p) return p;
    }
  return null;
}

function leafOf(node: Node, panelId: string): LeafNode | null {
  if (node.type === "leaf") return node.data.views.includes(panelId) ? node : null;
  for (const c of node.data) {
    const r = leafOf(c, panelId);
    if (r) return r;
  }
  return null;
}

/** Normalise: drop empty leaves, collapse single-child branches without flipping orientation,
    and rescale survivors so a branch keeps its total extent. Returns the replacement nodes. */
function norm(node: Node): Node[] {
  if (node.type === "leaf") return node.data.views.length ? [node] : [];
  const kids = normChildren(node.data);
  if (kids.length >= 2) {
    node.data = kids;
    return [node];
  }
  const c = kids[0];
  if (!c) return [];
  if (c.type === "leaf") {
    c.size = sizeOf(node);
    return [c];
  }
  const tot = total(c.data) || 1;
  for (const x of c.data) x.size = (sizeOf(x) * sizeOf(node)) / tot;
  return c.data;
}

/** Normalise a list of siblings and rescale them to the extent they had before. */
function normChildren(children: Node[]): Node[] {
  const was = total(children);
  const kids = children.flatMap(norm);
  const now = total(kids);
  if (now > 0 && was > 0 && Math.abs(now - was) > 1e-9)
    for (const k of kids) k.size = (sizeOf(k) * was) / now;
  return kids;
}

/** In place: take `panelId` out of its group and tidy the tree. */
function removeInPlace(j: SerializedLayout, panelId: string): boolean {
  const leaf = leafOf(rootOf(j), panelId);
  if (!leaf) return false;
  leaf.data.views = leaf.data.views.filter((v) => v !== panelId);
  if (leaf.data.activeView === panelId) {
    const next = leaf.data.views[0];
    if (next === undefined) delete leaf.data.activeView;
    else leaf.data.activeView = next;
  }
  let root = j.grid.root as unknown as Node;
  if (root.type === "leaf") {
    // a root that is itself a group: its only group just emptied, so the root becomes an empty branch
    const emptied = root;
    root = { type: "branch", data: [emptied], size: sizeOf(emptied) };
    setRoot(j, root);
  }
  root.data = normChildren(root.data);
  promoteLoneBranch(j);
  return true;
}

/** A root whose only child is a branch: promote that branch and flip `grid.orientation`, so
    every node keeps the axis it had (its depth drops by one). */
function promoteLoneBranch(j: SerializedLayout): void {
  const kids = rootOf(j).data;
  const only = kids[0];
  if (kids.length !== 1 || only?.type !== "branch") return;
  setAxis(j, flip(getAxis(j)));
  only.size = getAxis(j) === "VERTICAL" ? j.grid.width : j.grid.height;
  setRoot(j, only);
}

function groupIdsOf(node: Node): string[] {
  return node.type === "leaf" ? [node.data.id] : node.data.flatMap(groupIdsOf);
}

/** Remove a panel. Pure: returns a copy, with the panel gone from the tree and `panels`. */
export function removePanel(j: SerializedLayout, panelId: string): SerializedLayout {
  const out = clone(j);
  if (!removeInPlace(out, panelId)) return out;
  delete out.panels[panelId];
  if (out.activeGroup !== undefined && !groupIdsOf(rootOf(out)).includes(out.activeGroup))
    delete out.activeGroup;
  return out;
}

/** Index in `path` of the widest ancestor whose `side` edge the leaf at the path's end lies on. */
function widest(j: SerializedLayout, path: Node[], side: Side): number {
  const axis = AXIS[side];
  let best = path.length - 1;
  for (let i = path.length - 2; i >= 0; i--) {
    const parent = path[i] as BranchNode;
    const idx = parent.data.indexOf(path[i + 1] as Node);
    if (orientAt(j, i) === axis) {
      const atEdge = before(side) ? idx === 0 : idx === parent.data.length - 1;
      if (!atEdge) break;
    }
    best = i;
  }
  return best;
}

function panelsUnder(node: Node, skip?: string): string[] {
  if (node.type === "branch") return node.data.flatMap((c) => panelsUnder(c, skip));
  const vs = node.data.views.filter((v) => v !== skip);
  const shown = vs.find((v) => v === node.data.activeView) ?? vs[0];
  return shown === undefined ? [] : [shown];
}

/** What a span from group `groupId` toward `side` would cover: the ancestor depth (root = 0)
    and the visible panel of every group under it (minus `skip`, the panel being moved). */
export function spanTarget(
  j: SerializedLayout,
  groupId: string,
  side: Side,
  skip?: string,
): { depth: number; panels: string[] } {
  const path = pathTo(rootOf(j), groupId);
  if (!path) return { depth: -1, panels: [] };
  const k = widest(j, path, side);
  return { depth: k, panels: panelsUnder(path[k] as Node, skip) };
}

/** True when the span option would do the same as the plain one: the widest ancestor is the
    group itself, or its parent along the same axis. Also true for an unknown group. */
export function isDuplicateSpan(j: SerializedLayout, groupId: string, side: Side): boolean {
  const path = pathTo(rootOf(j), groupId);
  if (!path) return true;
  const k = widest(j, path, side);
  const last = path.length - 1;
  return k === last || (k === last - 1 && orientAt(j, k) === AXIS[side]);
}

function freshGroupId(j: SerializedLayout): string {
  const used = new Set(groupIdsOf(rootOf(j)));
  let n = 1;
  while (used.has(`n${n}`)) n++;
  return `n${n}`;
}

/** Layout with `panelId` moved into a new group at `side` of group `groupId`.
    scope "panel": the new column/row takes space from that group only;
    scope "span": it spans the widest container whose `side` edge the group sits on.
    Returns null when the panel or group is unknown, or the target held only the moved panel. */
export function createBeside(
  j: SerializedLayout,
  panelId: string,
  groupId: string,
  side: Side,
  scope: Scope,
): SerializedLayout | null {
  const out = clone(j);
  const axis = AXIS[side];
  const path0 = pathTo(rootOf(out), groupId);
  if (!path0) return null;
  let targetRef = path0[scope === "span" ? widest(out, path0, side) : path0.length - 1] as Node;
  const id = freshGroupId(out);
  const oldRoot = rootOf(out);
  if (!removeInPlace(out, panelId)) return null;
  // removal may promote a new root; a target of "the whole window" then means that new root
  if (targetRef === oldRoot) targetRef = rootOf(out);
  const path = pathToNode(rootOf(out), targetRef);
  // the target only held the moved panel, or the moved panel was the only one
  if (!path || rootOf(out).data.length === 0) return null;
  const t = path[path.length - 1] as Node;
  const depth = path.length - 1;
  const leaf: LeafNode = {
    type: "leaf",
    data: { views: [panelId], activeView: panelId, id },
    size: 0,
  };
  out.activeGroup = id;
  const share = t.type === "leaf" && scope === "panel" ? 0.5 : 1 / 3;
  const intoBranch = (b: BranchNode): void => {
    const tot = total(b.data);
    for (const x of b.data) x.size = sizeOf(x) * (1 - share);
    leaf.size = tot * share;
    if (before(side)) b.data.unshift(leaf);
    else b.data.push(leaf);
  };

  if (depth === 0) {
    const root = t as BranchNode;
    const ext = axis === "HORIZONTAL" ? out.grid.width : out.grid.height;
    const lone = root.data.length === 1 ? root.data[0] : undefined;
    if (lone) {
      // a root with one child has no real axis yet: turn it to `axis` and add beside the child
      lone.size = ext;
      root.size = axis === "HORIZONTAL" ? out.grid.height : out.grid.width;
      setAxis(out, axis);
      intoBranch(root);
    } else if (getAxis(out) === axis) intoBranch(root);
    else {
      root.size = ext * (1 - share);
      leaf.size = ext * share;
      setRoot(out, {
        type: "branch",
        data: before(side) ? [leaf, root] : [root, leaf],
        size: axis === "HORIZONTAL" ? out.grid.height : out.grid.width,
      });
      setAxis(out, axis);
    }
    return out;
  }

  const parent = path[depth - 1] as BranchNode;
  if (orientAt(out, depth - 1) === axis) {
    leaf.size = sizeOf(t) * share;
    t.size = sizeOf(t) * (1 - share);
    const i = parent.data.indexOf(t);
    parent.data.splice(before(side) ? i : i + 1, 0, leaf);
    return out;
  }
  if (t.type === "branch") {
    intoBranch(t);
    return out;
  }
  // a leaf across the axis: wrap it in a new branch, split evenly
  const wrap: BranchNode = { type: "branch", data: [], size: sizeOf(t) };
  t.size = 1000;
  leaf.size = 1000;
  wrap.data = before(side) ? [leaf, t] : [t, leaf];
  parent.data[parent.data.indexOf(t)] = wrap;
  promoteLoneBranch(out); // the wrapped leaf may have been the root's only child
  return out;
}
