/* The pure dock tree (ported from spikes/dock-option-a/index.html, <tree-core>) and its
   converters to and from Dockview's JSON. Geometry numbers come from the Task 1 spike:
   docs/superpowers/spikes/2026-12-02-dock-geometry-spike.md. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { SerializedLayout } from "../../src/ui/layout/dock-tree.js";
import {
  addTab,
  type DockLeaf,
  type DockSplit,
  type DockTree,
  floorOf,
  floorsFor,
  fromSerialized,
  groupMin,
  groupOf,
  keepShown,
  layoutRects,
  leavesOf,
  loadable,
  normalize,
  type Rect,
  removePanel,
  shape,
  toSerialized,
  wrapLeaves,
} from "../../src/ui/layout/dock-tree.js";
import { presetLayout, presetTree } from "../../src/ui/layout/presets.js";
import { migrateLayout, validateLayout } from "../../src/ui/layout/validate.js";

const leaf = (id: string, tabs: string[], active?: string): DockLeaf => ({
  t: "leaf",
  id,
  tabs: [...tabs],
  active: active ?? (tabs[0] as string),
});
const split = (dir: "row" | "col", kids: DockTree[], sizes?: number[]): DockSplit => ({
  t: "split",
  dir,
  kids,
  sizes: sizes ?? kids.map(() => 1 / kids.length),
});

// The prototype's presets (test-tree.cjs), with the app's panel id for Live Checks.
const edit = () =>
  split(
    "col",
    [
      split(
        "row",
        [leaf("g2", ["problems"]), leaf("g1", ["preview"]), leaf("g3", ["inspector"])],
        [0.2, 0.56, 0.24],
      ),
      leaf("g4", ["timeline"]),
    ],
    [0.7, 0.3],
  );
const compact = () =>
  split(
    "col",
    [
      split("row", [leaf("g2", ["problems", "inspector"]), leaf("g1", ["preview"])], [0.3, 0.7]),
      leaf("g4", ["timeline"]),
    ],
    [0.68, 0.32],
  );

/** The prototype's planTab (Task 3 ports it): remove, then add as a tab. */
const tabDrop = (t: DockTree, pid: string, gid: string, index: number) =>
  addTab(removePanel(t, pid).tree as DockTree, gid, pid, index);

const GAP = 4;
const DOCK = { width: 1280, height: 744 };
const FLOOR = () => ({ width: 60, height: 60 });
const BUILT_IN = ["preview", "checks", "inspector", "timeline"];
const title = (id: string) => id[0]?.toUpperCase() + id.slice(1);

type JNode = { type: "leaf" | "branch"; data: unknown; size?: number };
type JLeafData = { views: string[]; activeView?: string; id: string };
const rootOf = (j: SerializedLayout) => j.grid.root as unknown as JNode;
const kidsOf = (n: JNode) => n.data as JNode[];

/** What Dockview's `toJSON` writes after loading `j` (spike, Step 1): every size is the drawn
    length, net of the gap: gross − gap·(n − 1)/n. The root's own size and the grid stay. */
function savedByDockview(j: SerializedLayout, gap: number): SerializedLayout {
  const out = structuredClone(j);
  const walk = (n: JNode): void => {
    if (n.type !== "branch") return;
    const ks = kidsOf(n);
    const share = (gap * (ks.length - 1)) / ks.length;
    for (const k of ks) {
      k.size = (k.size ?? 0) - share;
      walk(k);
    }
  };
  walk(rootOf(out));
  return out;
}

/** Every split's sizes, depth first, as one list: what a round trip must keep. */
function allSizes(j: SerializedLayout): number[] {
  const out: number[] = [];
  const walk = (n: JNode): void => {
    if (n.type !== "branch") return;
    for (const k of kidsOf(n)) {
      out.push(k.size ?? 0);
      walk(k);
    }
  };
  walk(rootOf(j));
  return out;
}

/** Shape, group ids and active tabs of a tree: what the converters must keep exactly. */
const ident = (t: DockTree): string =>
  t.t === "leaf"
    ? `${t.id}[${t.tabs.join(",")}]*${t.active}`
    : `${t.dir}(${t.kids.map(ident).join("|")})`;

const panelsFor = (t: DockTree): SerializedLayout["panels"] =>
  Object.fromEntries(
    leavesOf(t)
      .flatMap((l) => l.tabs)
      .map((id) => [id, { id, contentComponent: id, title: title(id) }]),
  );

/** A seeded random number generator (mulberry32), so a failing case can be replayed. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A random normalized tree: depth ≤ 4, ≤ 8 groups, 1–3 tabs each; directions alternate. */
function randomTree(rand: () => number): DockTree {
  let groups = 0;
  let panels = 0;
  const maxGroups = 2 + Math.floor(rand() * 7); // 2..8
  const mkLeaf = (): DockLeaf => {
    groups++;
    const tabs = Array.from({ length: 1 + Math.floor(rand() * 3) }, () => `p${panels++}`);
    return leaf(`g${groups}`, tabs, tabs[Math.floor(rand() * tabs.length)]);
  };
  const mk = (dir: "row" | "col", depth: number, budget: number): DockTree => {
    if (depth >= 4 || budget < 2 || (depth > 0 && rand() < 0.35)) return mkLeaf();
    const n = Math.min(budget, 2 + Math.floor(rand() * 3));
    const kids: DockTree[] = [];
    let left = budget;
    for (let i = 0; i < n; i++) {
      const give = i === n - 1 ? left : Math.max(1, Math.floor(left / (n - i)));
      left -= give;
      kids.push(mk(dir === "row" ? "col" : "row", depth + 1, give));
    }
    const raw = kids.map(() => 0.5 + rand());
    const sum = raw.reduce((a, b) => a + b, 0);
    return split(
      dir,
      kids,
      raw.map((r) => r / sum),
    );
  };
  return mk(rand() < 0.5 ? "row" : "col", 0, maxGroups);
}

const rectsOf = (t: DockTree, area: Rect, gap: number) => layoutRects(t, area, gap, FLOOR);
const AREA: Rect = { x: 0, y: 0, w: DOCK.width, h: DOCK.height };

/** A tree from JSON whose sizes are already gross (presets.ts writes gross sizes): with gap 0
    nothing is added back. */
const fromGross = (j: SerializedLayout) => fromSerialized(j, 0);

/** Dockview's own layout of a loaded JSON, written from its source (dockview-core.js), not from
    dock-tree.ts: `Splitview` saves proportions from the loaded sizes (constructor, 1451–1462),
    `layout` sets each view to round(proportion × length) (1655–1680), `distributeEmptySpace` gives
    what is left to the views from the LAST one back (1690–1713, no clamps here: every size is
    above its minimum), and `layoutViews` spends the margin (1742–1789). A branch child is laid
    out with its drawn size and its parent's orthogonal size, and its own splitview runs along that
    orthogonal size (`BranchNode.layout`). Also records, per branch, the length its splitview got,
    so the JSON's sizes can be checked against it. */
function dockviewLayout(j: SerializedLayout, gap: number) {
  const boxes = new Map<string, Rect>();
  const splits: { sizes: number[]; length: number }[] = [];
  const lay = (
    n: JNode,
    length: number,
    ortho: number,
    horizontal: boolean,
    x: number,
    y: number,
  ) => {
    const ks = kidsOf(n);
    const sizes = ks.map((k) => k.size ?? 0);
    splits.push({ sizes, length });
    const total = sizes.reduce((a, b) => a + b, 0);
    const items = sizes.map((s) => Math.round((s / total) * length));
    let delta = length - items.reduce((a, b) => a + b, 0);
    for (let i = items.length - 1; delta !== 0 && i >= 0; i--) {
      items[i] = (items[i] as number) + delta;
      delta = 0;
    }
    const margin = (gap * (ks.length - 1)) / ks.length;
    let left = 0;
    ks.forEach((k, i) => {
      const drawn = (items[i] as number) - margin;
      const off = i === 0 ? 0 : left + (i / (ks.length - 1)) * margin;
      left += items[i] as number;
      const bx = horizontal ? x + off : x;
      const by = horizontal ? y : y + off;
      if (k.type === "leaf")
        boxes.set(
          (k.data as JLeafData).id,
          horizontal ? { x: bx, y: by, w: drawn, h: ortho } : { x: bx, y: by, w: ortho, h: drawn },
        );
      else lay(k, ortho, drawn, !horizontal, bx, by);
    });
  };
  const h = j.grid.orientation === "HORIZONTAL";
  lay(rootOf(j), h ? j.grid.width : j.grid.height, h ? j.grid.height : j.grid.width, h, 0, 0);
  return { boxes, splits };
}

const nearRects = (got: Map<string, Rect>, want: Map<string, Rect>, eps: number, what: string) => {
  expect([...got.keys()].sort(), what).toEqual([...want.keys()].sort());
  for (const [id, r] of want)
    for (const k of ["x", "y", "w", "h"] as const)
      expect(Math.abs((got.get(id) as Rect)[k] - r[k]), `${what} ${id}.${k}`).toBeLessThanOrEqual(
        eps,
      );
};

/** row[a, col[b, row[c, d]], e] with Edit's shares: the inner row splits the col's drawn width,
    1280·0.56 → 717 gross − 8/3 = 714.33 px, which is fractional. */
const nested = () =>
  split(
    "row",
    [
      leaf("a", ["a"]),
      split("col", [leaf("b", ["b"]), split("row", [leaf("c", ["c"]), leaf("d", ["d"])])]),
      leaf("e", ["e"]),
    ],
    [0.2, 0.56, 0.24],
  );

describe("dock tree: removal (test-tree.cjs 194–198)", () => {
  it("remove Timeline from Edit", () => {
    expect(shape(removePanel(edit(), "timeline").tree as DockTree)).toBe(
      "row([problems]|[preview]|[inspector])",
    );
  });

  it("remove Preview then Inspector", () => {
    const once = removePanel(edit(), "preview").tree as DockTree;
    expect(shape(removePanel(once, "inspector").tree as DockTree)).toBe(
      "col([problems]|[timeline])",
    );
  });

  it("a lone group's share goes to the siblings that touched it", () => {
    const { tree, lone } = removePanel(edit(), "preview");
    expect(lone).toBe("g1");
    const row = (tree as DockSplit).kids[0] as DockSplit;
    expect(row.sizes[0]).toBeCloseTo(0.2 + 0.28);
    expect(row.sizes[1]).toBeCloseTo(0.24 + 0.28);
  });

  it("a tab leaves its group and the tab before it becomes active", () => {
    const t = split("row", [leaf("a", ["x", "y", "z"], "y"), leaf("b", ["w"])]);
    const { tree, lone } = removePanel(t, "y");
    expect(lone).toBeNull();
    expect(groupOf(tree as DockTree, "x")).toEqual(leaf("a", ["x", "z"], "x"));
  });

  it("removing a panel that is not in the tree gives an equal copy and no lone group", () => {
    const t = edit();
    const before = JSON.stringify(t);
    const r = removePanel(t, "nope");
    expect(r).toEqual({ tree: t, lone: null });
    expect(r.tree).not.toBe(t);
    expect(JSON.stringify(t)).toBe(before);
  });

  it("removing the only panel leaves no tree", () => {
    expect(removePanel(leaf("a", ["x"]), "x")).toEqual({ tree: null, lone: "a" });
  });

  it("does not change the tree it is given", () => {
    const t = edit();
    const before = JSON.stringify(t);
    removePanel(t, "preview");
    removePanel(t, "timeline");
    expect(JSON.stringify(t)).toBe(before);
  });
});

describe("dock tree: keepShown (#91, a plan made before a shown tab changed)", () => {
  // Timeline split off under a group: the plan was made when the shown tabs were these
  const planned = () =>
    split("col", [
      split("row", [leaf("a", ["x", "z"], "x"), leaf("b", ["v", "w"], "v")]),
      leaf("n", ["t"]),
    ]);
  const liveOf = (a: string, b: string) =>
    split("row", [leaf("a", ["x", "t", "z"], a), leaf("b", ["v", "w"], b)]);

  it("a group the move doesn't touch shows the tab shown now, not the one shown when planned", () => {
    const got = keepShown(planned(), liveOf("x", "w"), "t");
    expect(groupOf(got, "w")?.active).toBe("w");
    expect(groupOf(got, "x")?.active).toBe("x");
  });

  it("the group the tab leaves keeps the tab shown now", () => {
    expect(groupOf(keepShown(planned(), liveOf("z", "v"), "t"), "x")?.active).toBe("z");
  });

  it("when the moved tab is the one shown now, the tab before it is shown, as a move from now would", () => {
    const plan = planned();
    (groupOf(plan, "x") as DockLeaf).active = "z"; // planned with z shown
    expect(groupOf(keepShown(plan, liveOf("t", "v"), "t"), "x")?.active).toBe("x");
  });

  it("a tab alone in its group: the group goes, and the new group that reuses its id still shows the moved tab", () => {
    // live: t alone in group "a"; the split's plan puts it in a new leaf that keeps the id "a"
    const live = split("row", [leaf("a", ["t"]), leaf("b", ["v", "w"], "w")]);
    const plan = split("col", [leaf("b", ["v", "w"], "v"), leaf("a", ["t"])]);
    const got = keepShown(plan, live, "t");
    expect(groupOf(got, "t")).toEqual(leaf("a", ["t"], "t"));
    expect(groupOf(got, "w")?.active).toBe("w");
  });

  it("the moved tab's new group still shows it, and the plan's arrangement is kept", () => {
    const plan = planned();
    const before = JSON.stringify(plan);
    const got = keepShown(plan, liveOf("z", "w"), "t");
    expect(groupOf(got, "t")?.active).toBe("t");
    expect(shape(got)).toBe(shape(plan));
    expect(JSON.stringify(plan)).toBe(before); // the plan it is given is not changed
  });
});

describe("dock tree: tab drops", () => {
  it("(a) Edit: Inspector onto Preview as a tab", () => {
    expect(shape(tabDrop(edit(), "inspector", "g1", 1) as DockTree)).toBe(
      "col(row([problems]|[preview,inspector])|[timeline])",
    );
  });

  it("Compact: Timeline into the Problems group at index 1", () => {
    expect(shape(tabDrop(compact(), "timeline", "g2", 1) as DockTree)).toBe(
      "row([problems,timeline,inspector]|[preview])",
    );
  });

  it("the dropped tab becomes active, and the index is clamped", () => {
    const t = addTab(edit(), "g1", "x", 99) as DockTree;
    expect(groupOf(t, "x")).toEqual(leaf("g1", ["preview", "x"], "x"));
    expect(groupOf(addTab(edit(), "g1", "x", -3) as DockTree, "x")?.tabs).toEqual(["x", "preview"]);
  });

  it("an unknown group gives null", () => {
    expect(addTab(edit(), "nope", "x", 0)).toBeNull();
  });
});

describe("dock tree: normalize", () => {
  it("splices same-direction children into the parent, scaling their sizes", () => {
    const t = split(
      "row",
      [leaf("a", ["a"]), split("row", [leaf("b", ["b"]), leaf("c", ["c"])], [0.25, 0.75])],
      [0.6, 0.4],
    );
    const n = normalize(t) as DockSplit;
    expect(shape(n)).toBe("row([a]|[b]|[c])");
    expect(n.sizes[0]).toBeCloseTo(0.6);
    expect(n.sizes[1]).toBeCloseTo(0.1);
    expect(n.sizes[2]).toBeCloseTo(0.3);
  });

  it("replaces a one-child split by the child, never flipping an orientation", () => {
    const inner = split("col", [leaf("a", ["a"]), leaf("b", ["b"])]);
    expect(normalize(split("row", [inner], [1]))).toEqual(inner);
    const deep = split("row", [
      split("col", [split("row", [leaf("a", ["a"]), leaf("b", ["b"])])], [1]),
      leaf("c", ["c"]),
    ]);
    expect(shape(normalize(deep))).toBe("row([a]|[b]|[c])");
  });

  it("rescales sizes to sum to 1", () => {
    const n = normalize(split("col", [leaf("a", ["a"]), leaf("b", ["b"])], [2, 6])) as DockSplit;
    expect(n.sizes).toEqual([0.25, 0.75]);
  });
});

describe("dock tree: wrapLeaves", () => {
  it("puts a new leaf under Preview, taking `share` of Preview only", () => {
    const base = removePanel(edit(), "timeline").tree as DockTree;
    const t = wrapLeaves(base, ["g1"], "bottom", leaf("g4", ["timeline"]), 0.3) as DockTree;
    expect(shape(t)).toBe("row([problems]|col([preview]|[timeline])|[inspector])");
    const col = (t as DockSplit).kids[1] as DockSplit;
    expect(col.sizes).toEqual([0.7, 0.3]);
  });

  it("wraps a whole dock edge, and a run of siblings", () => {
    const base = removePanel(edit(), "timeline").tree as DockTree;
    const all = wrapLeaves(base, ["g1", "g2", "g3"], "bottom", leaf("g4", ["timeline"]), 0.3);
    expect(shape(all as DockTree)).toBe("col(row([problems]|[preview]|[inspector])|[timeline])");
    const run = wrapLeaves(base, ["g1", "g3"], "bottom", leaf("g4", ["timeline"]), 0.3);
    expect(shape(run as DockTree)).toBe(
      "row([problems]|col(row([preview]|[inspector])|[timeline]))",
    );
  });

  it("gives null when no node or run holds exactly those groups", () => {
    const base = removePanel(edit(), "timeline").tree as DockTree;
    expect(wrapLeaves(base, ["g2", "g3"], "bottom", leaf("g4", ["timeline"]), 0.3)).toBeNull();
  });
});

describe("layoutRects (Task 1 measurements)", () => {
  // Measured on the Edit preset as presets.ts builds it, dock 1280×744, gap 4 (spike, Step 1).
  const MEASURED: Record<string, Rect> = {
    "2": { x: 0, y: 0, w: 253.33, h: 519 },
    "1": { x: 257.33, y: 0, w: 714.33, h: 519 },
    "3": { x: 975.66, y: 0, w: 304.33, h: 519 },
    "4": { x: 0, y: 523, w: 1280, h: 221 },
  };
  const near = (got: Map<string, Rect>) => {
    for (const [id, want] of Object.entries(MEASURED)) {
      const r = got.get(id) as Rect;
      for (const k of ["x", "y", "w", "h"] as const)
        expect(Math.abs(r[k] - want[k]), `${id}.${k}`).toBeLessThanOrEqual(0.05);
    }
  };

  it("the Edit preset's fractions give the boxes Dockview drew, within 0.05 px", () => {
    const t = split(
      "col",
      [
        split(
          "row",
          [leaf("2", ["checks"]), leaf("1", ["preview"]), leaf("3", ["inspector"])],
          [0.2, 0.56, 0.24],
        ),
        leaf("4", ["timeline"]),
      ],
      [0.7, 0.3],
    );
    near(rectsOf(t, AREA, GAP));
  });

  it("Dockview's own toJSON of that layout converts to the same boxes", () => {
    const saved = {
      grid: {
        root: {
          type: "branch",
          data: [
            {
              type: "branch",
              data: [
                {
                  type: "leaf",
                  data: { views: ["checks"], activeView: "checks", id: "2" },
                  size: 253.33,
                },
                {
                  type: "leaf",
                  data: { views: ["preview"], activeView: "preview", id: "1" },
                  size: 714.33,
                },
                {
                  type: "leaf",
                  data: { views: ["inspector"], activeView: "inspector", id: "3" },
                  size: 304.33,
                },
              ],
              size: 519,
            },
            {
              type: "leaf",
              data: { views: ["timeline"], activeView: "timeline", id: "4" },
              size: 221,
            },
          ],
          size: 1280,
        },
        width: 1280,
        height: 744,
        orientation: "VERTICAL",
      },
      panels: panelsFor(leaf("x", BUILT_IN)),
      activeGroup: "1",
    } as unknown as SerializedLayout;
    near(rectsOf(fromSerialized(saved, GAP), AREA, GAP));
  });

  it("the area's origin offsets every box; edges are flush, gaps exactly one gap wide", () => {
    const r = rectsOf(edit(), { x: 4, y: 10, w: 1280, h: 744 }, GAP);
    expect(r.get("g2")).toMatchObject({ x: 4, y: 10 });
    const a = r.get("g2") as Rect;
    const b = r.get("g1") as Rect;
    const c = r.get("g3") as Rect;
    expect(b.x - (a.x + a.w)).toBeCloseTo(GAP, 9);
    expect(c.x - (b.x + b.w)).toBeCloseTo(GAP, 9);
    expect(c.x + c.w).toBeCloseTo(4 + 1280, 9);
  });

  it("a nested split's leftover sub-px goes to its last child, as Dockview's distributeEmptySpace does", () => {
    const r = rectsOf(nested(), AREA, GAP);
    // the inner row splits 714.33: gross 357 + 357 (= round), and the 1/3 px left goes to d
    const col = 717 - 8 / 3;
    expect((r.get("c") as Rect).w).toBeCloseTo(357 - 2, 9);
    expect((r.get("d") as Rect).w).toBeCloseTo(col - 357 - 2, 9); // 355.33
    expect((r.get("d") as Rect).w).toBeCloseTo(1066 / 3, 9);
    expect((r.get("d") as Rect).x + (r.get("d") as Rect).w).toBeCloseTo(256 + 4 / 3 + col, 9); // the col starts at 256 + 1·4/3;
    nearRects(
      r,
      dockviewLayout(toSerialized(nested(), DOCK, GAP, panelsFor(nested()), FLOOR), GAP).boxes,
      1e-6,
      "nested",
    );
  });

  it("the root is laid out at whole px, as Dockview's grid is", () => {
    const r = rectsOf(edit(), { x: 4, y: 4, w: 1279.6, h: 743.4 }, GAP);
    const g3 = r.get("g3") as Rect;
    const g4 = r.get("g4") as Rect;
    expect(g3.x + g3.w).toBeCloseTo(4 + 1280, 9);
    expect(g4.y + g4.h).toBeCloseTo(4 + 743, 9);
  });

  it("a root holding one leaf fills the area", () => {
    expect(rectsOf(leaf("1", ["preview"]), AREA, GAP).get("1")).toEqual(AREA);
  });
});

describe("converters: net → gross", () => {
  it("a row of three with net sizes 253.33, 714.33, 304.33 and gap 4 sums to 1280 gross", () => {
    const j = {
      grid: {
        root: {
          type: "branch",
          data: [
            {
              type: "leaf",
              data: { views: ["checks"], activeView: "checks", id: "2" },
              size: 253.33,
            },
            {
              type: "leaf",
              data: { views: ["preview"], activeView: "preview", id: "1" },
              size: 714.33,
            },
            {
              type: "leaf",
              data: { views: ["inspector"], activeView: "inspector", id: "3" },
              size: 304.33,
            },
          ],
          size: 744,
        },
        width: 1280,
        height: 744,
        orientation: "HORIZONTAL",
      },
      panels: panelsFor(leaf("x", ["checks", "preview", "inspector"])),
    } as unknown as SerializedLayout;
    const t = fromSerialized(j, GAP) as DockSplit;
    expect(t.dir).toBe("row");
    [256, 717, 307].forEach((g, i) => {
      expect(Math.abs((t.sizes[i] as number) - g / 1280), `fraction ${i}`).toBeLessThanOrEqual(
        1e-5,
      );
    });
    const out = toSerialized(t, DOCK, GAP, j.panels, FLOOR);
    const sizes = allSizes(out);
    expect(sizes).toEqual([256, 717, 307]);
    expect(sizes.reduce((a, b) => a + b, 0)).toBe(1280);
    expect(rootOf(out).size).toBe(744);
  });
});

describe("converters: built-in presets", () => {
  it("presets are built as trees: Edit's shares, and a panel that isn't registered is taken out", () => {
    const t = presetTree("Edit", BUILT_IN) as DockSplit;
    expect(t.dir).toBe("col");
    expect(t.sizes).toEqual([0.7, 0.3]);
    expect((t.kids[0] as DockSplit).sizes.map((x) => Math.round(x * 100))).toEqual([20, 56, 24]);
    expect(leavesOf(t).map((l) => [l.id, l.tabs])).toEqual([
      ["2", ["checks"]],
      ["1", ["preview"]],
      ["3", ["inspector"]],
      ["4", ["timeline"]],
    ]);
    const some = presetTree("Edit", ["preview", "timeline"]) as DockTree;
    expect(leavesOf(some).flatMap((l) => l.tabs)).toEqual(["preview", "timeline"]);
    expect(presetTree("Focus", BUILT_IN)).toEqual(leaf("1", ["preview"]));
    expect(presetTree("Edit", [])).toBeNull();
    expect(presetTree("Nope", BUILT_IN)).toBeNull();
  });

  it("a preset is serialised at the dock's size and gap, stamped from minOf, Preview's group active", () => {
    const j = presetLayout("Edit", DOCK, BUILT_IN, title, GAP, () => ({
      width: 60,
      height: 60,
    })) as SerializedLayout;
    expect(j.activeGroup).toBe("1");
    expect(j.grid).toMatchObject({ width: DOCK.width, height: DOCK.height });
    expect(j.panels.preview).toMatchObject({ title: "Preview", minimumWidth: expect.any(Number) });
    expect((j.panels.preview?.minimumWidth ?? 0) >= 60).toBe(true);
    // the same JSON the converters write for its tree
    const t = presetTree("Edit", BUILT_IN) as DockTree;
    expect(allSizes(j)).toEqual(
      allSizes(
        toSerialized(
          t,
          DOCK,
          GAP,
          j.panels,
          floorsFor(t, () => ({ width: 60, height: 60 }), GAP),
        ),
      ),
    );
  });

  for (const name of ["Edit", "Focus", "Compact"]) {
    it(`${name} round-trips with its ids, active tabs and sizes (net + share, ±1 px)`, () => {
      const preset = presetLayout(name, DOCK, BUILT_IN, title) as SerializedLayout;
      // Dockview loads the preset (rounding to whole px), then saves net sizes.
      const loaded = toSerialized(
        fromGross(preset),
        DOCK,
        GAP,
        preset.panels,
        FLOOR,
        preset.activeGroup,
      );
      const saved = savedByDockview(loaded, GAP);
      const t = fromSerialized(saved, GAP);
      const out = toSerialized(t, DOCK, GAP, saved.panels, FLOOR, saved.activeGroup);
      expect(ident(t)).toBe(ident(fromGross(preset)));
      expect(out.activeGroup).toBe(preset.activeGroup);
      expect(out.grid).toMatchObject({
        width: 1280,
        height: 744,
        orientation: preset.grid.orientation,
      });
      const want = allSizes(loaded);
      const got = allSizes(out);
      expect(got.length).toBe(want.length);
      for (const [i, g] of got.entries())
        expect(Math.abs(g - (want[i] as number))).toBeLessThanOrEqual(1);
      expect(validateLayout(out, BUILT_IN)).toBe(true);
    });
  }

  it("the Edit preset loads at Dockview's own rounding: 256, 717, 307 wide; 521, 223 high", () => {
    const preset = presetLayout("Edit", DOCK, BUILT_IN, title) as SerializedLayout;
    const out = toSerialized(fromGross(preset), DOCK, GAP, preset.panels, FLOOR);
    expect(allSizes(out)).toEqual([521, 256, 717, 307, 223]);
  });
});

describe("converters: details", () => {
  it("a root holding one leaf converts both ways", () => {
    const focus = presetLayout("Focus", DOCK, BUILT_IN, title) as SerializedLayout;
    const t = fromSerialized(focus, GAP);
    expect(t).toEqual(leaf("1", ["preview"]));
    const out = toSerialized(t, DOCK, GAP, focus.panels, FLOOR, "1");
    expect(out.grid.orientation).toBe("HORIZONTAL");
    expect(rootOf(out)).toEqual({
      type: "branch",
      data: [
        { type: "leaf", data: { views: ["preview"], activeView: "preview", id: "1" }, size: 1280 },
      ],
      size: 744,
    });
    expect(out.activeGroup).toBe("1");
    expect(validateLayout(out, BUILT_IN)).toBe(true);
  });

  it("a root branch whose only child is a branch collapses without flipping it", () => {
    const j = {
      grid: {
        root: {
          type: "branch",
          data: [
            {
              type: "branch",
              data: [
                { type: "leaf", data: { views: ["a"], id: "1" }, size: 370 },
                { type: "leaf", data: { views: ["b"], id: "2" }, size: 370 },
              ],
              size: 1280,
            },
          ],
          size: 744,
        },
        width: 1280,
        height: 744,
        orientation: "HORIZONTAL",
      },
      panels: panelsFor(leaf("x", ["a", "b"])),
    } as unknown as SerializedLayout;
    const t = fromSerialized(j, GAP);
    expect(shape(t)).toBe("col([a]|[b])");
    expect(groupOf(t, "a")?.active).toBe("a");
    const out = toSerialized(t, DOCK, GAP, j.panels, FLOOR);
    expect(out.grid.orientation).toBe("VERTICAL");
    expect(allSizes(out)).toEqual([372, 372]);
    expect(rootOf(out).size).toBe(1280);
  });

  it("every panel gets both minimums from its group's floor, replacing old stamps", () => {
    const t = compact();
    const panels = panelsFor(t);
    (panels.problems as { minimumWidth?: number }).minimumWidth = 999;
    (panels.preview as { maximumWidth?: number }).maximumWidth = 2000;
    const floorOf = (g: string) =>
      g === "g2" ? { width: 240, height: 120 } : { width: 64, height: 66 };
    const out = toSerialized(t, DOCK, GAP, panels, floorOf);
    expect(out.panels.problems).toMatchObject({ minimumWidth: 240, minimumHeight: 120 });
    expect(out.panels.inspector).toMatchObject({ minimumWidth: 240, minimumHeight: 120 });
    expect(out.panels.timeline).toMatchObject({ minimumWidth: 64, minimumHeight: 66 });
    expect(out.panels.preview).toMatchObject({
      id: "preview",
      maximumWidth: 2000,
      minimumWidth: 64,
    });
    expect(panels.problems).toMatchObject({ minimumWidth: 999 }); // the input is not changed
  });

  it("keeps only the panels in the tree, and the active group only if it still exists", () => {
    const t = removePanel(edit(), "timeline").tree as DockTree;
    const out = toSerialized(t, DOCK, GAP, panelsFor(edit()), FLOOR, "g4");
    expect(Object.keys(out.panels).sort()).toEqual(["inspector", "preview", "problems"]);
    expect(out.activeGroup).toBeUndefined();
    expect(toSerialized(t, DOCK, GAP, panelsFor(edit()), FLOOR, "g1").activeGroup).toBe("g1");
  });

  it("a fractional dock size is rounded, and gross sizes sum exactly at every level", () => {
    const out = toSerialized(
      edit(),
      { width: 1279.6, height: 743.4 },
      GAP,
      panelsFor(edit()),
      FLOOR,
    );
    expect(out.grid).toMatchObject({ width: 1280, height: 743 });
    const root = rootOf(out);
    expect(kidsOf(root).reduce((a, k) => a + (k.size ?? 0), 0)).toBe(743);
    const row = kidsOf(root)[0] as JNode;
    expect(kidsOf(row).reduce((a, k) => a + (k.size ?? 0), 0)).toBe(1280);
    for (const s of allSizes(out)) expect(Number.isInteger(s)).toBe(true);
  });

  it("a nested split's children sum to its own drawn length, rounded", () => {
    // A child's children split its parent's drawn length across it: the col's children split
    // the top row's drawn height, and the inner row's children split the col's drawn width.
    const t = split(
      "col",
      [
        split("row", [
          leaf("a", ["a"]),
          split("col", [leaf("b", ["b"]), split("row", [leaf("c", ["c"]), leaf("d", ["d"])])]),
        ]),
        leaf("e", ["e"]),
      ],
      [0.5, 0.5],
    );
    const out = toSerialized(t, { width: 1001, height: 745 }, GAP, panelsFor(t), FLOOR);
    const top = kidsOf(rootOf(out))[0] as JNode; // gross 373 (745 → 373 + 372), drawn 371
    expect(top.size).toBe(373);
    const col = kidsOf(top)[1] as JNode; // gross 500 or 501 of 1001
    const colKids = kidsOf(col);
    expect(colKids.reduce((a, k) => a + (k.size ?? 0), 0)).toBe(371); // the top row's drawn height
    const inner = colKids[1] as JNode;
    const drawn = (inner.size ?? 0) - GAP / 2;
    expect(kidsOf(inner).reduce((a, k) => a + (k.size ?? 0), 0)).toBe(
      Math.round((col.size ?? 0) - GAP / 2),
    );
    expect(drawn).toBeGreaterThan(0);
  });

  it("a split nested under a three-child split splits its rounded drawn length", () => {
    const out = toSerialized(nested(), DOCK, GAP, panelsFor(nested()), FLOOR);
    const col = kidsOf(rootOf(out))[1] as JNode;
    expect(col.size).toBe(717);
    expect(kidsOf(col).reduce((a, k) => a + (k.size ?? 0), 0)).toBe(744);
    const inner = kidsOf(col)[1] as JNode;
    const sizes = kidsOf(inner).map((k) => k.size ?? 0);
    for (const s of sizes) expect(Number.isInteger(s)).toBe(true);
    expect(sizes.reduce((a, b) => a + b, 0)).toBe(714); // round(717 − 8/3)
  });

  it("a panel missing from `panels` gets a default entry with both minimums", () => {
    const out = toSerialized(leaf("1", ["x"]), DOCK, GAP, {}, FLOOR);
    expect(out.panels).toEqual({
      x: { id: "x", contentComponent: "x", minimumWidth: 60, minimumHeight: 60 },
    });
  });

  it("normalizes the tree first, so Dockview's alternating orientations always hold", () => {
    const flat = split(
      "row",
      [leaf("a", ["a"]), split("row", [leaf("b", ["b"]), leaf("c", ["c"])], [0.5, 0.5])],
      [0.5, 0.5],
    );
    const p = panelsFor(flat);
    const out = toSerialized(flat, DOCK, GAP, p, FLOOR);
    expect(out).toEqual(toSerialized(normalize(flat), DOCK, GAP, p, FLOOR));
    expect(allSizes(out)).toEqual([640, 320, 320]);
    const lone = split("col", [split("row", [leaf("a", ["a"]), leaf("b", ["b"])])], [1]);
    const out2 = toSerialized(lone, DOCK, GAP, panelsFor(lone), FLOOR);
    expect(out2.grid.orientation).toBe("HORIZONTAL");
    expect(validateLayout(out2, ["a", "b"])).toBe(true);
    nearRects(rectsOf(lone, AREA, GAP), rectsOf(normalize(lone), AREA, GAP), 0, "lone");
  });

  describe("sizes never go negative or below the stamped floor", () => {
    const row3 = (sizes: number[]) =>
      split("row", [leaf("a", ["a"]), leaf("b", ["b"]), leaf("c", ["c"])], sizes);

    it("a group below its floor takes the space from its siblings, the largest one first", () => {
      // a narrow side group keeps its size: the big middle one pays (whole-branch review L3)
      const floorOf = (g: string) =>
        g === "a" ? { width: 300, height: 60 } : { width: 60, height: 60 };
      const t = row3([0.05, 0.75, 0.2]); // 64, 960, 256
      const out = toSerialized(t, DOCK, GAP, panelsFor(t), floorOf);
      expect(allSizes(out)).toEqual([300, 724, 256]);
      const r = layoutRects(t, AREA, GAP, floorOf);
      expect((r.get("a") as Rect).w).toBeCloseTo(300 - 8 / 3, 9);
      nearRects(r, dockviewLayout(out, GAP).boxes, 1e-6, "clamped");
    });

    it("a fractional floor is met with whole px", () => {
      const floorOf = (g: string) =>
        g === "a" ? { width: 240.5, height: 60 } : { width: 60, height: 60 };
      const t = row3([0.05, 0.75, 0.2]);
      expect(allSizes(toSerialized(t, DOCK, GAP, panelsFor(t), floorOf))[0]).toBe(241);
    });

    it("a nested split's floor includes its own gap share, so its groups keep their floors", () => {
      // row[a, col[b, row[c, d]]]: c and d need 300 wide each. The inner row is drawn at the
      // col's gross − 2 (the outer row's share), so the col needs 300 + 300 + that 2 px.
      const floorOf = (g: string) =>
        g === "c" || g === "d" ? { width: 300, height: 60 } : { width: 60, height: 60 };
      const t = split(
        "row",
        [
          leaf("a", ["a"]),
          split("col", [leaf("b", ["b"]), split("row", [leaf("c", ["c"]), leaf("d", ["d"])])]),
        ],
        [0.6, 0.4],
      );
      const out = toSerialized(t, DOCK, GAP, panelsFor(t), floorOf);
      const col = kidsOf(rootOf(out))[1] as JNode;
      const inner = kidsOf(col)[1] as JNode;
      expect(kidsOf(inner).map((k) => k.size)).toEqual([300, 300]);
      expect(col.size).toBe(602);
      const r = layoutRects(t, AREA, GAP, floorOf);
      for (const id of ["c", "d"]) expect((r.get(id) as Rect).w).toBeCloseTo(300 - 2, 9);
      nearRects(r, dockviewLayout(out, GAP).boxes, 1e-6, "nested floor");
    });

    it("a split's floor is its children's: summed along its axis, the largest across it", () => {
      const floorOf = (g: string) =>
        g === "b" ? { width: 400, height: 60 } : { width: 60, height: 60 };
      const t = split(
        "row",
        [leaf("a", ["a"]), split("col", [leaf("b", ["b"]), leaf("c", ["c"])])],
        [0.8, 0.2],
      );
      expect(allSizes(toSerialized(t, DOCK, GAP, panelsFor(t), floorOf)).slice(0, 2)).toEqual([
        880,
        400, // b's 400 is a gross floor relative to the row, as Dockview reads it
      ]);
    });

    it("a group in a column holds its floor's share once, as Dockview's branch minimum does", () => {
      // row[a, col[g, x], b], the col squeezed to 1 %: g's floor is 100 + the row's 8/3 share.
      // Dockview's BranchNode minimum is the largest of its children's, with no share added,
      // so the col stops at 103 gross, g drawn at 100.33 (not 106 gross, 103.33 drawn).
      const minOf = (pid: string) =>
        pid === "g" ? { width: 100, height: 60 } : { width: 60, height: 60 };
      const t = split(
        "row",
        [leaf("a", ["a"]), split("col", [leaf("g", ["g"]), leaf("x", ["x"])]), leaf("b", ["b"])],
        [0.6, 0.01, 0.39],
      );
      const floors = floorsFor(t, minOf, GAP);
      expect(allSizes(toSerialized(t, DOCK, GAP, panelsFor(t), floors))[1]).toBe(103);
      const g = layoutRects(t, AREA, GAP, floors).get("g") as Rect;
      expect(g.w).toBeCloseTo(103 - 8 / 3, 9);
    });

    it("a tiny share is raised to the floor, and never drawn negative even with no floors", () => {
      const t = split("row", [leaf("a", ["a"]), leaf("b", ["b"])], [0.0001, 0.9999]);
      expect(allSizes(toSerialized(t, DOCK, GAP, panelsFor(t), FLOOR))).toEqual([60, 1220]);
      const bare = layoutRects(t, AREA, GAP);
      for (const r of bare.values()) expect(r.w).toBeGreaterThanOrEqual(0);
      const none = () => ({ width: 0, height: 0 });
      for (const s of allSizes(toSerialized(t, DOCK, GAP, panelsFor(t), none)))
        expect(s).toBeGreaterThanOrEqual(GAP / 2);
    });

    it("a dock too small for every floor shares its length by the floors", () => {
      const t = row3([0.1, 0.1, 0.8]);
      const out = toSerialized(t, { width: 100, height: 100 }, GAP, panelsFor(t), FLOOR);
      expect(allSizes(out)).toEqual([34, 33, 33]);
    });

    it("an invalid tree (a negative or non-finite share) throws", () => {
      expect(() => toSerialized(row3([-0.2, 0.6, 0.6]), DOCK, GAP, {}, FLOOR)).toThrow();
      expect(() => layoutRects(row3([Number.NaN, 0.5, 0.5]), AREA, GAP)).toThrow();
    });
  });

  it("a layout saved before the rename (problems) still converts after migrateLayout", () => {
    const FIXTURE = new URL("../fixtures/layout/default-layout.json", import.meta.url);
    const old = JSON.parse(readFileSync(FIXTURE, "utf8")) as SerializedLayout;
    const j = migrateLayout(old) as SerializedLayout;
    const t = fromSerialized(j, GAP);
    expect(groupOf(t, "checks")).toEqual(leaf("2", ["checks", "assets"], "checks"));
    expect(groupOf(t, "problems")).toBeUndefined();
    const out = toSerialized(t, { width: 1400, height: 900 }, GAP, j.panels, FLOOR, j.activeGroup);
    const known = ["preview", "checks", "assets", "inspector", "code", "timeline"];
    expect(validateLayout(out, known)).toBe(true);
    expect(out.panels.checks).toMatchObject({ id: "checks", title: "Live Checks" });
    expect(out.activeGroup).toBe("1");
  });

  it("does not change the layout or tree it is given", () => {
    const j = presetLayout("Compact", DOCK, BUILT_IN, title) as SerializedLayout;
    const before = JSON.stringify(j);
    const t = fromSerialized(j, GAP);
    const tb = JSON.stringify(t);
    toSerialized(t, DOCK, GAP, j.panels, FLOOR);
    expect(JSON.stringify(j)).toBe(before);
    expect(JSON.stringify(t)).toBe(tb);
  });
});

describe("converters: 200 random trees", () => {
  const CASES = 200;
  const SIZES = [DOCK, { width: 2259, height: 1215 }];

  it("tree → JSON → Dockview's save → tree keeps shape, ids, active tabs and boxes (±1 px)", () => {
    const rand = rng(20261202);
    for (let i = 0; i < CASES; i++) {
      const t = randomTree(rand);
      const size = SIZES[i % 2] as typeof DOCK;
      const area = { x: 0, y: 0, w: size.width, h: size.height };
      const j = toSerialized(t, size, GAP, panelsFor(t), FLOOR);
      const back = fromSerialized(savedByDockview(j, GAP), GAP);
      expect(ident(back), `case ${i}`).toBe(ident(t));
      const a = rectsOf(t, area, GAP);
      const b = rectsOf(back, area, GAP);
      for (const [id, r] of a)
        for (const k of ["x", "y", "w", "h"] as const)
          expect(
            Math.abs((b.get(id) as Rect)[k] - r[k]),
            `case ${i} ${id}.${k}`,
          ).toBeLessThanOrEqual(1);
    }
  });

  it("Dockview's save → tree → JSON gives back the loaded layout exactly (net + share)", () => {
    const rand = rng(7);
    for (let i = 0; i < CASES; i++) {
      const t = randomTree(rand);
      const size = SIZES[i % 2] as typeof DOCK;
      const loaded = toSerialized(t, size, GAP, panelsFor(t), FLOOR, "g1");
      const saved = savedByDockview(loaded, GAP);
      const out = toSerialized(
        fromSerialized(saved, GAP),
        size,
        GAP,
        saved.panels,
        FLOOR,
        saved.activeGroup,
      );
      expect(out, `case ${i}`).toEqual(loaded);
    }
  });

  it("every split's sizes are whole px summing exactly to its rounded length", () => {
    const rand = rng(31);
    for (let i = 0; i < CASES; i++) {
      const t = randomTree(rand);
      const size = SIZES[i % 2] as typeof DOCK;
      const { splits } = dockviewLayout(toSerialized(t, size, GAP, panelsFor(t), FLOOR), GAP);
      for (const sp of splits) {
        for (const v of sp.sizes) expect(Number.isInteger(v), `case ${i}`).toBe(true);
        expect(
          sp.sizes.reduce((a, b) => a + b, 0),
          `case ${i}`,
        ).toBe(Math.round(sp.length));
      }
    }
  });

  it("layoutRects draws what Dockview lays out from toSerialized's JSON (to 1e-6 px)", () => {
    const rand = rng(99);
    for (let i = 0; i < CASES; i++) {
      const t = randomTree(rand);
      const size = SIZES[i % 2] as typeof DOCK;
      const area = { x: 0, y: 0, w: size.width, h: size.height };
      const j = toSerialized(t, size, GAP, panelsFor(t), FLOOR);
      nearRects(rectsOf(t, area, GAP), dockviewLayout(j, GAP).boxes, 1e-6, `case ${i}`);
    }
  });
});

describe("group floors (the rule the planner refuses by and the stamp Task 4 writes)", () => {
  const minOf = (pid: string) =>
    pid === "inspector" ? { width: 240, height: 60 } : { width: 60, height: 60 };

  it("a group's minimum is the largest of its tabs', per axis", () => {
    const g = leaf("g", ["a", "b"]);
    const m = (pid: string) =>
      pid === "a" ? { width: 200, height: 10 } : { width: 20, height: 90 };
    expect(groupMin(g, m)).toEqual({ width: 200, height: 90 });
  });

  it("adds the gap share of the nearest split along each axis", () => {
    // Edit: Inspector is one of three in a row (share 4·2/3) inside a col of two (share 2)
    const f = floorOf(edit(), "g3", minOf, GAP);
    expect(f.width).toBeCloseTo(240 + 8 / 3, 9);
    expect(f.height).toBeCloseTo(62, 9);
    // Timeline spans the full width: no split along its width, so no share
    expect(floorOf(edit(), "g4", minOf, GAP)).toEqual({ width: 60, height: 62 });
  });

  it("finds the nearest split along an axis through a split across it", () => {
    // row[a, col[b, c]]: b's width share is the row's, its height share the col's
    const t = split("row", [leaf("a", ["a"]), split("col", [leaf("b", ["b"]), leaf("c", ["c"])])]);
    expect(floorOf(t, "b", () => ({ width: 100, height: 100 }), GAP)).toEqual({
      width: 102,
      height: 102,
    });
  });

  it("a root holding one group has no share", () => {
    expect(floorOf(leaf("g", ["inspector"]), "g", minOf, GAP)).toEqual({ width: 240, height: 60 });
  });

  it("floorsFor is floorOf as one closure over the tree, and zero for an unknown group", () => {
    const f = floorsFor(edit(), minOf, GAP);
    expect(f("g3")).toEqual(floorOf(edit(), "g3", minOf, GAP));
    expect(f("nope")).toEqual({ width: 0, height: 0 });
  });

  it("holds a group at its minimum in layoutRects", () => {
    // Inspector squeezed to 10 % of 1280: raised to its floor, so drawn at 240 at least
    const t = edit();
    (t.kids[0] as DockSplit).sizes = [0.3, 0.6, 0.1];
    const r = layoutRects(t, { x: 0, y: 0, w: 1280, h: 744 }, GAP, floorsFor(t, minOf, GAP));
    expect((r.get("g3") as Rect).w).toBeGreaterThanOrEqual(240);
  });
});

describe("loadable: every load is stamped from the registry (Task 4)", () => {
  const min240 = (pid: string) =>
    pid === "inspector" ? { width: 240, height: 60 } : { width: 60, height: 60 };

  it("a group in a row of three gets the share on its floor width; a full-width one none", () => {
    // Edit with gap 4: Inspector is one of three in a row, Timeline spans the full width
    const j = savedByDockview(toSerialized(edit(), DOCK, GAP, panelsFor(edit()), FLOOR), GAP);
    const out = loadable(j, DOCK, GAP, () => ({ width: 240, height: 60 }));
    expect(out.panels.inspector?.minimumWidth).toBeCloseTo(242 + 2 / 3, 9);
    expect(out.panels.timeline?.minimumWidth).toBe(240);
  });

  it("stamps both axes on every tab of a group with the group floor, the largest tab's", () => {
    // Compact: Live Checks (60) and Inspector (240) share g2, Live Checks active
    const j = savedByDockview(toSerialized(compact(), DOCK, GAP, panelsFor(compact()), FLOOR), GAP);
    const out = loadable(j, DOCK, GAP, min240);
    const floor = floorOf(compact(), "g2", min240, GAP);
    for (const id of ["problems", "inspector"])
      expect(out.panels[id]).toMatchObject({
        minimumWidth: floor.width,
        minimumHeight: floor.height,
      });
    expect(floor.width).toBeCloseTo(242, 9);
    for (const p of Object.values(out.panels)) {
      expect(typeof p.minimumWidth).toBe("number");
      expect(typeof p.minimumHeight).toBe("number");
    }
  });

  it("a saved layout stamped with other numbers is re-stamped on load", () => {
    const j = savedByDockview(toSerialized(edit(), DOCK, GAP, panelsFor(edit()), FLOOR), GAP);
    for (const p of Object.values(j.panels))
      Object.assign(p, { minimumWidth: 999, minimumHeight: 1 });
    const out = loadable(j, DOCK, GAP, min240);
    const f = floorsFor(edit(), min240, GAP);
    expect(out.panels.problems).toMatchObject({ minimumWidth: 60 + 8 / 3, minimumHeight: 62 });
    expect(out.panels.inspector).toMatchObject(
      (({ width, height }) => ({ minimumWidth: width, minimumHeight: height }))(f("g3")),
    );
    expect(j.panels.problems?.minimumWidth).toBe(999); // the input is not changed
  });

  it("reads Dockview's net sizes back to the same gross sizes, and keeps the active group", () => {
    const gross = toSerialized(edit(), DOCK, GAP, panelsFor(edit()), FLOOR, "g3");
    const out = loadable(savedByDockview(gross, GAP), DOCK, GAP, FLOOR);
    expect(allSizes(out)).toEqual(allSizes(gross));
    expect(out.activeGroup).toBe("g3");
  });

  it("raises a group saved below its new minimum, the space taken from its siblings", () => {
    const t = edit();
    (t.kids[0] as DockSplit).sizes = [0.3, 0.6, 0.1];
    const j = savedByDockview(toSerialized(t, DOCK, GAP, panelsFor(t), FLOOR), GAP);
    const out = loadable(j, DOCK, GAP, min240);
    const r = layoutRects(fromSerialized(out, 0), AREA, GAP);
    expect((r.get("g3") as Rect).w).toBeGreaterThanOrEqual(240 - 1e-9);
  });

  it("an old v0.6 layout (gap 0) with a side column under the new floor: the largest sibling pays, the narrow side panel keeps its size", () => {
    // the whole-branch review's probe: Live Checks 30 px wide, Preview the big one, Inspector 300
    const t = edit();
    (t.kids[0] as DockSplit).sizes = [30 / 1280, 950 / 1280, 300 / 1280];
    const j = toSerialized(t, DOCK, 0, panelsFor(t), () => ({ width: 0, height: 0 }));
    const row = (out: SerializedLayout) =>
      kidsOf(kidsOf(rootOf(out))[0] as JNode).map((k) => k.size as number);
    const free = row(loadable(j, DOCK, GAP, () => ({ width: 0, height: 0 })));
    const got = row(loadable(j, DOCK, GAP, FLOOR));
    expect(got[0]).toBeGreaterThan(free[0] as number); // Live Checks raised to its floor
    expect(got[2]).toBe(free[2]); // Inspector untouched
    expect(got[1]).toBe((free[1] as number) - ((got[0] as number) - (free[0] as number)));
  });

  it("a dock that measures 0 × 0 lays out at the saved grid's size; no size is ever 0", () => {
    const j = savedByDockview(toSerialized(edit(), DOCK, GAP, panelsFor(edit()), FLOOR), GAP);
    const out = loadable(j, { width: 0, height: 0 }, GAP, FLOOR);
    expect([out.grid.width, out.grid.height]).toEqual([DOCK.width, DOCK.height]);
    expect(allSizes(out)).toEqual(allSizes(loadable(j, DOCK, GAP, FLOOR)));
    // and with no size known at all, the layout is left as it is rather than zeroed
    const blank = { ...j, grid: { ...j.grid, width: 0, height: 0 } };
    const kept = loadable(blank, { width: 0, height: 0 }, GAP, FLOOR);
    expect(allSizes(kept)).toEqual(allSizes(j));
    expect(allSizes(kept).every((n) => n > 0)).toBe(true);
  });

  it("lays out at the dock's size now, not the saved grid's", () => {
    const j = savedByDockview(toSerialized(edit(), DOCK, GAP, panelsFor(edit()), FLOOR), GAP);
    const out = loadable(j, { width: 2259, height: 1215 }, GAP, FLOOR);
    expect([out.grid.width, out.grid.height]).toEqual([2259, 1215]);
  });
});

describe("dock-tree.ts imports", () => {
  const src = readFileSync(new URL("../../src/ui/layout/dock-tree.ts", import.meta.url), "utf8");

  it("imports nothing but types from dockview-core", () => {
    const imports = [...src.matchAll(/^\s*(?:import|export)\b[^;]*?from\s+["']([^"']+)["']/gms)];
    for (const m of imports) {
      expect(m[0]).toMatch(/^\s*import\s+type\b/);
      expect(m[1]).toBe("dockview-core");
    }
    expect(src).not.toMatch(/^\s*import\s*["']/m); // a bare side-effect import
    expect(src).not.toMatch(/\brequire\(|\bimport\(/);
  });

  it("uses no DOM globals", () => {
    const code = src.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, "");
    expect(code).not.toMatch(
      /\b(document|window|globalThis|getComputedStyle|HTMLElement|Element|requestAnimationFrame|navigator|localStorage)\b/,
    );
  });
});
