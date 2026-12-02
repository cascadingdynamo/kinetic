/* The pure dock tree (ported from spikes/dock-option-a/index.html, <tree-core>) and its
   converters to and from Dockview's JSON. Geometry numbers come from the Task 1 spike:
   docs/superpowers/spikes/2026-12-02-dock-geometry-spike.md. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  addTab,
  type DockLeaf,
  type DockSplit,
  type DockTree,
  fromSerialized,
  groupOf,
  layoutRects,
  leavesOf,
  normalize,
  type Rect,
  removePanel,
  shape,
  toSerialized,
  wrapLeaves,
} from "../../src/ui/layout/dock-tree.js";
import { presetLayout } from "../../src/ui/layout/presets.js";
import type { SerializedLayout } from "../../src/ui/layout/tree.js";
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

const rectsOf = (t: DockTree, area: Rect, gap: number) => layoutRects(t, area, gap);
const AREA: Rect = { x: 0, y: 0, w: DOCK.width, h: DOCK.height };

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
    const out = toSerialized(t, DOCK, GAP, j.panels, FLOOR);
    const sizes = allSizes(out);
    expect(sizes).toEqual([256, 717, 307]);
    expect(sizes.reduce((a, b) => a + b, 0)).toBe(1280);
    expect(rootOf(out).size).toBe(744);
  });
});

describe("converters: built-in presets", () => {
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

/** A tree from JSON whose sizes are already gross (presets.ts writes gross sizes): with gap 0
    nothing is added back. */
const fromGross = (j: SerializedLayout) => fromSerialized(j, 0);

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

  it("layoutRects and toSerialized are one computation: boxes follow the JSON's gross sizes", () => {
    const rand = rng(99);
    for (let i = 0; i < CASES; i++) {
      const t = randomTree(rand);
      const j = toSerialized(t, DOCK, GAP, panelsFor(t), FLOOR);
      const rects = rectsOf(t, AREA, GAP);
      // walk the JSON with Dockview's formula (spike, Step 1) and compare every leaf box
      const walk = (n: JNode, horizontal: boolean, r: Rect): void => {
        if (n.type === "leaf") {
          const got = rects.get((n.data as JLeafData).id) as Rect;
          for (const k of ["x", "y", "w", "h"] as const)
            expect(Math.abs(got[k] - r[k]), `case ${i} ${k}`).toBeLessThanOrEqual(1e-6);
          return;
        }
        const ks = kidsOf(n);
        const share = (GAP * (ks.length - 1)) / ks.length;
        let p = 0;
        ks.forEach((k, idx) => {
          const s = k.size ?? 0;
          const off = p + (idx * GAP) / ks.length;
          const box = horizontal
            ? { x: r.x + off, y: r.y, w: s - share, h: r.h }
            : { x: r.x, y: r.y + off, w: r.w, h: s - share };
          walk(k, !horizontal, box);
          p += s;
        });
      };
      walk(rootOf(j), j.grid.orientation === "HORIZONTAL", AREA);
    }
  });
});

describe("dock-tree.ts imports", () => {
  const src = readFileSync(new URL("../../src/ui/layout/dock-tree.ts", import.meta.url), "utf8");

  it("imports nothing but types from ./tree.js or dockview-core", () => {
    const imports = [...src.matchAll(/^\s*import\b[^;]*?from\s+["']([^"']+)["']/gms)];
    for (const m of imports) {
      expect(m[0]).toMatch(/^\s*import\s+type\b/);
      expect(["./tree.js", "dockview-core"]).toContain(m[1]);
    }
    expect(src).not.toMatch(/\brequire\(|\bimport\(/);
  });

  it("uses no DOM globals", () => {
    const code = src.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, "");
    expect(code).not.toMatch(
      /\b(document|window|globalThis|getComputedStyle|HTMLElement|Element|requestAnimationFrame|navigator|localStorage)\b/,
    );
  });
});
