/* The keyboard path's list of drops (design §6): every layout the drag can make is in the
   two-step chooser, and nothing else. The drag side is found by driving the real drag machine
   over fake geometry (as layout-drag.test.ts does): every band at every entry segment, a slide
   to every other point on the same seam, on both sides, every strip slot and every body. */
import { describe, expect, it } from "vitest";
import {
  type DockLeaf,
  type DockSplit,
  type DockTree,
  layoutRects,
  leavesOf,
  type MinOf,
  type Rect,
  shape,
} from "../../src/ui/layout/dock-tree.js";
import {
  createDragMachine,
  type DragDeps,
  type DragGeometry,
  type DragHandlers,
  dropView,
  type OverlayView,
} from "../../src/ui/layout/drag.js";
import { type Cand, type Line, planSplit, planTab, seamLines } from "../../src/ui/layout/seams.js";
import {
  dropTargets,
  type MoveStep,
  moveSteps,
  shownTabStep,
} from "../../src/ui/layout/targets.js";
import { tokenPx } from "./look-scan.js";

const leaf = (id: string, tabs: string[], active?: string): DockLeaf => ({
  t: "leaf",
  id,
  tabs: [...tabs],
  active: active ?? (tabs[0] as string),
});
const split = (dir: "row" | "col", kids: DockTree[], sizes: number[]): DockSplit => ({
  t: "split",
  dir,
  kids,
  sizes,
});
// The prototype's trees (test-tree.cjs).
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
const bStart = () =>
  split(
    "row",
    [
      leaf("g2", ["problems"]),
      leaf("g1", ["preview"]),
      leaf("g3", ["inspector", "timeline"], "timeline"),
    ],
    [0.2, 0.56, 0.24],
  );

const GAP = 4;
const AREA: Rect = { x: 4, y: 36, w: 1272, h: 720 };
const STRIP_H = 28;
const TAB_W = 80;
const MIN60: MinOf = () => ({ width: 60, height: 60 });
const TITLES: Record<string, string> = {
  problems: "Problems",
  preview: "Preview",
  inspector: "Inspector",
  timeline: "Timeline",
};
const titleOf = (id: string) => TITLES[id] ?? id;
const DEPS = { area: AREA, gap: GAP, minOf: MIN60, titleOf };

/** Fake strips: each group's tabs spread evenly over its strip, so every slot can be hit. */
function geometry(tree: DockTree): DragGeometry {
  const R = layoutRects(tree, AREA, GAP);
  return {
    dock: AREA,
    tree,
    gap: GAP,
    edgeHit: tokenPx("--k-dock-edge-hit"),
    strips: leavesOf(tree).map((l) => {
      const b = R.get(l.id) as Rect;
      return {
        group: l.id,
        rect: { x: b.x, y: b.y, w: b.w, h: STRIP_H },
        mids: l.tabs.map((_, i) => b.x + (b.w * (i + 0.5)) / l.tabs.length),
      };
    }),
    touch: false,
    minOf: MIN60,
    tab: { w: TAB_W, h: STRIP_H },
    viewport: { w: 1280, h: 800 },
  };
}

/** What the drag reaches for `pid`, found by moving the pointer: each layout's shape, and each
    layout with the groups it is placed by (`shape|groups`: a split's wrapped groups, the home
    group left out when the panel was alone in it; a tab drop's group), which tells which
    neighbour gives up the space. */
function dragReach(tree: DockTree, pid: string): { shapes: Set<string>; placed: Set<string> } {
  const geo = geometry(tree);
  let view: OverlayView | null = null;
  let handlers: DragHandlers | null = null;
  const deps: DragDeps = {
    begin: () => geo,
    title: titleOf,
    isMaximized: () => false,
    render: (v) => {
      view = v ?? view;
    },
    end: () => {},
    listen: (h) => {
      handlers = h;
      return () => {};
    },
  };
  const m = createDragMachine(deps);
  const pt = (x: number, y: number) => ({
    pointerId: 1,
    pointerType: "mouse",
    clientX: x,
    clientY: y,
  });
  const home = leavesOf(tree).find((l) => l.tabs.includes(pid)) as DockLeaf;
  const hs = geo.strips.find((s) => s.group === home.id);
  if (!hs) throw new Error("no home strip");
  const x0 = hs.mids[home.tabs.indexOf(pid)] as number;
  const y0 = hs.rect.y + STRIP_H / 2;
  m.press(pt(x0, y0), pid, {} as HTMLElement);
  m.move(pt(x0, y0 + 5));
  if (!handlers || !view) throw new Error("the drag did not start");
  const bands = (view as OverlayView).bands.map((b) => b.rect);
  const out = new Set<string>();
  const placed = new Set<string>();
  const lone = home.tabs.length === 1 ? home.id : null;
  const record = () => {
    const st = m.state();
    if (st.kind !== "dragging") return;
    const t = st.target;
    if (t.k === "seam" && t.at === "split") {
      out.add(shape(t.plan));
      const W = t.cand.W.filter((g) => g !== lone).sort();
      placed.add(`${shape(t.plan)}|${W.join(",")}`);
    }
    if (t.k === "tab") {
      const p = planTab(tree, pid, t.group, t.index);
      if (p) {
        out.add(shape(p));
        placed.add(`${shape(p)}|${t.group}`);
      }
    }
  };
  const away = () => m.move(pt(-100, -100)); // off the dock: the next band entered is a new entry
  // sample points inside every band piece: a grid along it, near both edges across it
  const pts: [number, number][] = [];
  for (const r of bands) {
    const along = r.w >= r.h;
    const len = along ? r.w : r.h;
    const start = along ? r.x : r.y;
    const qs = new Set<number>([start + 0.5, start + len / 2, start + len - 0.5]);
    for (let q = start + 6; q < start + len; q += 12) qs.add(q);
    const ps = along ? [r.y + 1, r.y + r.h - 1] : [r.x + 1, r.x + r.w - 1];
    for (const q of qs) for (const p of ps) pts.push(along ? [q, p] : [p, q]);
  }
  // one representative point per (seam, entry segment, side)
  const reps = new Map<Line, Map<string, [number, number]>>();
  for (const [x, y] of pts) {
    away();
    m.move(pt(x, y));
    const st = m.state();
    if (st.kind !== "dragging" || st.target.k !== "seam") continue;
    const { line, sel } = st.target;
    let byLine = reps.get(line);
    if (!byLine) {
      byLine = new Map();
      reps.set(line, byLine);
    }
    const k = `${sel.anchor}:${sel.side}`;
    if (!byLine.has(k)) byLine.set(k, [x, y]);
  }
  for (const byLine of reps.values()) {
    const list = [...byLine.values()];
    for (const a of list)
      for (const b of list) {
        away();
        m.move(pt(a[0], a[1]));
        m.move(pt(b[0], b[1]));
        record();
      }
  }
  // every strip slot (the own strip's too: a reorder), and every other group's body
  const R = layoutRects(tree, AREA, GAP);
  for (const s of geo.strips) {
    const edges = [s.rect.x + 1, ...s.mids, s.rect.x + s.rect.w - 1];
    for (let i = 0; i + 1 < edges.length; i++) {
      away();
      m.move(pt(((edges[i] as number) + (edges[i + 1] as number)) / 2, s.rect.y + STRIP_H / 2));
      record();
    }
    if (s.group === home.id) continue;
    const b = R.get(s.group) as Rect;
    away();
    m.move(pt(b.x + b.w / 2, b.y + STRIP_H + (b.h - STRIP_H) / 2));
    record();
  }
  m.cancel("esc");
  return { shapes: out, placed };
}

/** Every drop `dropTargets` lists, with the groups it is placed by. */
function targetPlaced(tree: DockTree, pid: string): Set<string> {
  return new Set(
    dropTargets(tree, pid, DEPS).map((t) => `${t.shape}|${[...t.groups].sort().join(",")}`),
  );
}

/** Every layout shape listed across both steps of the chooser. */
function menuShapes(steps: MoveStep[]): Set<string> {
  return new Set(steps.flatMap((s) => s.items.map((i) => i.shape)));
}

const sorted = (s: Set<string>) => [...s].sort();

/** The prototype's seeded generator (an LCG) and its size jiggle (layout-seams.test.ts). */
function lcg(seed0: number) {
  let seed = seed0;
  const rand = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
  const jig = (n: DockTree): void => {
    if (n.t !== "split") return;
    const v = n.kids.map(() => 0.3 + rand());
    const t = v.reduce((a, b) => a + b);
    n.sizes = v.map((x) => x / t);
    n.kids.forEach(jig);
  };
  return { rand, jig };
}

/** 100 seeded layouts: Edit and Compact, each moved by up to 4 random drops and jiggled. */
function randomTrees(): DockTree[] {
  const { rand, jig } = lcg(23);
  const out: DockTree[] = [];
  const pids = Object.keys(TITLES);
  for (let it = 0; it < 100; it++) {
    let tree: DockTree = (it % 2 ? compact : edit)();
    const steps = 1 + Math.floor(rand() * 4);
    for (let step = 0; step < steps; step++) {
      jig(tree);
      const pid = pids[Math.floor(rand() * pids.length)] as string;
      const plans: DockTree[] = [];
      for (const L of seamLines(tree, AREA, GAP))
        for (const c of L.cands) {
          const r = planSplit(tree, pid, c as Cand, `r${it}s${step}`, AREA, GAP, MIN60);
          if (r.plan) plans.push(r.plan);
        }
      for (const g of leavesOf(tree)) {
        const p = planTab(tree, pid, g.id, 0);
        if (p) plans.push(p);
      }
      if (!plans.length) break;
      tree = plans[Math.floor(rand() * plans.length)] as DockTree;
    }
    jig(tree);
    out.push(tree);
  }
  return out;
}

const labels = (steps: MoveStep[], step: string) =>
  steps.find((s) => s.label === step)?.items.map((i) => i.label);

describe("targets: the menus reach exactly what the drag reaches", () => {
  it("the own group's slots are in both: a reorder, by drag and by In This Group…", () => {
    const tree = bStart();
    for (const pid of ["inspector", "timeline"]) {
      const d = dragReach(tree, pid);
      const own = moveSteps(tree, pid, DEPS).find((s) => s.label === "In This Group…");
      expect(own?.items.length).toBe(1);
      for (const t of own?.items ?? []) {
        expect(d.shapes).toContain(t.shape);
        expect(d.placed).toContain(`${t.shape}|g3`);
      }
    }
  });

  it("Edit and Compact, every panel", () => {
    for (const tree of [edit(), compact()])
      for (const l of leavesOf(tree))
        for (const pid of l.tabs) {
          const d = dragReach(tree, pid);
          expect(d.shapes.size).toBeGreaterThan(3);
          expect(sorted(menuShapes(moveSteps(tree, pid, DEPS)))).toEqual(sorted(d.shapes));
          expect(sorted(targetPlaced(tree, pid))).toEqual(sorted(d.placed));
        }
  });

  it("100 seeded random layouts, every panel", () => {
    let compared = 0;
    for (const tree of randomTrees())
      for (const l of leavesOf(tree))
        for (const pid of l.tabs) {
          const d = dragReach(tree, pid);
          const m = menuShapes(moveSteps(tree, pid, DEPS));
          expect(sorted(m), `${shape(tree)} moving ${pid}`).toEqual(sorted(d.shapes));
          // the same layouts, placed by the same neighbours (which side of a seam gives up space)
          expect(sorted(targetPlaced(tree, pid)), `${shape(tree)} moving ${pid}`).toEqual(
            sorted(d.placed),
          );
          compared++;
        }
    expect(compared).toBeGreaterThanOrEqual(400);
  }, 120_000);
});

describe("targets: words and order", () => {
  it("Edit, Timeline: step one names every other group and panel", () => {
    const steps = moveSteps(edit(), "timeline", DEPS);
    expect(steps.map((s) => s.label)).toEqual([
      "Tab with Problems…",
      "Tab with Preview…",
      "Tab with Inspector…",
      "Next to Problems…",
      "Next to Preview…",
      "Next to Inspector…",
    ]);
  });

  it("a tab step lists its slots", () => {
    const steps = moveSteps(compact(), "timeline", DEPS);
    expect(labels(steps, "Tab with Problems and Inspector…")).toEqual([
      "First Tab",
      "After Problems",
      "After Inspector",
    ]);
    expect(labels(steps, "Tab with Preview…")).toEqual(["First Tab", "After Preview"]);
  });

  it("Next to Preview: narrowest first, above, under, left, right; no layout twice", () => {
    const steps = moveSteps(edit(), "timeline", DEPS);
    const list = steps.find((s) => s.label === "Next to Preview…")?.items ?? [];
    // the top edge is not a target (the strips sit on it), so nothing opens above Preview
    expect(list.map((i) => i.label).slice(0, 3)).toEqual([
      "Under Preview",
      "Left of Preview",
      "Right of Preview",
    ]);
    expect(new Set(list.map((i) => i.shape)).size).toBe(list.length);
    for (let i = 1; i < list.length; i++)
      expect((list[i] as { groups: string[] }).groups.length).toBeGreaterThanOrEqual(
        (list[i - 1] as { groups: string[] }).groups.length,
      );
  });

  it("the prototype's four 'Try these' cases", () => {
    // (a) Edit: Inspector onto Preview as a tab
    expect(labels(moveSteps(edit(), "inspector", DEPS), "Tab with Preview…")).toEqual([
      "First Tab",
      "After Preview",
    ]);
    // (b) Edit: Timeline under Preview, then slid along under Inspector too
    expect(labels(moveSteps(edit(), "timeline", DEPS), "Next to Preview…")).toContain(
      "Under Preview and Inspector",
    );
    // (c) Edit: Problems to the right edge, a full-height column
    expect(labels(moveSteps(edit(), "problems", DEPS), "Next to Inspector…")).toContain(
      "Down the Right Side",
    );
    // (d) bStart: Timeline out of Inspector's group, full width at the bottom
    expect(labels(moveSteps(bStart(), "timeline", DEPS), "Next to Preview…")).toContain(
      "Across the Bottom",
    );
  });

  it("Live Checks (Problems) next to Preview in Edit: today's place is not offered", () => {
    const list = labels(moveSteps(edit(), "problems", DEPS), "Next to Preview…") ?? [];
    expect(list).not.toContain("Left of Preview");
    expect(list).not.toContain("Above Preview");
    expect(list).toContain("Under Preview");
    expect(list).toContain("Right of Preview");
    expect(new Set(list).size).toBe(list.length);
  });

  it("a panel sharing its group can go beside its own group's other tabs", () => {
    const steps = moveSteps(compact(), "inspector", DEPS);
    expect(steps.some((s) => s.label === "Tab with Problems…")).toBe(false);
    expect(labels(steps, "Next to Problems…")).toContain("Right of Problems");
  });

  it("one Next to entry per group, named by all its tabs: step two names only what was picked", () => {
    const steps = moveSteps(compact(), "timeline", DEPS);
    expect(steps.map((s) => s.label)).toEqual([
      "Tab with Problems and Inspector…",
      "Tab with Preview…",
      "Next to Problems and Inspector…",
      "Next to Preview…",
    ]);
    // no list repeated under a second name
    const lists = steps
      .filter((s) => s.kind === "next")
      .map((s) => s.items.map((i) => i.label).join("|"));
    expect(new Set(lists).size).toBe(lists.length);
  });

  it("each step carries its id and its menu's words, apart for two panels of one title", () => {
    const twins = split(
      "row",
      [leaf("a", ["x.one"]), leaf("b", ["x.two"]), leaf("c", ["preview"])],
      [0.3, 0.3, 0.4],
    );
    const same = {
      ...DEPS,
      titleOf: (id: string) => (id.startsWith("x.") ? "Notes" : titleOf(id)),
    };
    const steps = moveSteps(twins, "preview", same);
    expect(steps.map((s) => s.label)).toEqual([
      "Tab with Notes…",
      "Tab with Notes…",
      "Next to Notes…",
      "Next to Notes…",
    ]);
    expect(new Set(steps.map((s) => s.id)).size).toBe(4);
    expect(steps.map((s) => s.chooser)).toEqual([
      "Move Preview to a Tab with Notes",
      "Move Preview to a Tab with Notes",
      "Move Preview Next to Notes",
      "Move Preview Next to Notes",
    ]);
  });

  it("In This Group… comes first, only for a group of two or more tabs", () => {
    const steps = moveSteps(compact(), "inspector", DEPS);
    expect(steps.map((s) => s.label)).toEqual([
      "In This Group…",
      "Tab with Preview…",
      "Tab with Timeline…",
      "Next to Problems…",
      "Next to Preview…",
      "Next to Timeline…",
    ]);
    expect(steps[0]).toMatchObject({
      id: "tab:g2",
      kind: "tab",
      target: "g2",
      chooser: "Move Inspector in This Group",
    });
    // a panel alone in its group has no place to go in it
    expect(moveSteps(compact(), "timeline", DEPS).some((s) => s.label === "In This Group…")).toBe(
      false,
    );
    expect(moveSteps(edit(), "preview", DEPS).some((s) => s.label === "In This Group…")).toBe(
      false,
    );
  });

  it("In This Group…'s step two: First Tab / After <tab>, without the place the tab is in now", () => {
    expect(labels(moveSteps(compact(), "inspector", DEPS), "In This Group…")).toEqual([
      "First Tab",
    ]);
    expect(labels(moveSteps(compact(), "problems", DEPS), "In This Group…")).toEqual([
      "After Inspector",
    ]);
    const three = split(
      "row",
      [leaf("a", ["problems", "preview", "inspector"]), leaf("b", ["timeline"])],
      [0.5, 0.5],
    );
    expect(labels(moveSteps(three, "preview", DEPS), "In This Group…")).toEqual([
      "First Tab",
      "After Inspector",
    ]);
    expect(labels(moveSteps(three, "problems", DEPS), "In This Group…")).toEqual([
      "After Preview",
      "After Inspector",
    ]);
    expect(labels(moveSteps(three, "inspector", DEPS), "In This Group…")).toEqual([
      "First Tab",
      "After Problems",
    ]);
    // each one is a reorder in the group, its index counting the tabs without the panel
    const items = moveSteps(three, "preview", DEPS)[0]?.items ?? [];
    expect(items.map((i) => i.drop)).toEqual([
      { k: "tab", group: "a", index: 0 },
      { k: "tab", group: "a", index: 2 },
    ]);
  });

  it("dropTargets: a panel not in the tree has none", () => {
    expect(dropTargets(edit(), "nobody", DEPS)).toEqual([]);
  });
});

describe("dropView: a menu's preview draws the drag's marks for the drop", () => {
  it("a split: the slot whole on its bar, hairlines, no bands", () => {
    const tree = edit();
    const t = dropTargets(tree, "timeline", DEPS).find(
      (x) => x.label === "Under Preview and Inspector",
    );
    if (t?.drop.k !== "split") throw new Error("no target");
    const v = dropView(geometry(tree), "timeline", t.drop, "Timeline");
    expect(v?.slot?.fresh).toBe(false);
    expect(v?.slot?.edge).toBe("top");
    expect(v?.bar).not.toBeNull();
    expect(v?.wash).toBeNull();
    expect(v?.chip).toBeNull();
    // the slot touches the bar
    const slot = v?.slot as Rect;
    const bar = v?.bar as Rect;
    expect(Math.abs(slot.y - (bar.y + bar.h))).toBeLessThanOrEqual(GAP);
  });

  it("a tab drop: the wash and the chip at its index", () => {
    const tree = edit();
    const v = dropView(geometry(tree), "timeline", { k: "tab", group: "g1", index: 1 }, "Timeline");
    expect(v?.chip).toMatchObject({ group: "g1", index: 1, title: "Timeline" });
    expect(v?.wash).not.toBeNull();
    expect(v?.slot).toBeNull();
    expect(v?.bar).toBeNull();
  });

  it("a reorder: the chip at its slot in the strip as drawn, the lifted tab still in it", () => {
    const tree = compact();
    // Problems after Inspector: drop index 1 (without Problems), strip slot 2
    const a = dropView(geometry(tree), "problems", { k: "tab", group: "g2", index: 1 }, "Problems");
    expect(a?.chip).toMatchObject({ group: "g2", index: 2, title: "Problems" });
    expect(a?.wash).not.toBeNull();
    // Inspector first: before Problems, slot 0
    const b = dropView(
      geometry(tree),
      "inspector",
      { k: "tab", group: "g2", index: 0 },
      "Inspector",
    );
    expect(b?.chip).toMatchObject({ group: "g2", index: 0 });
  });
});

describe("moving the shown tab one place (#87)", () => {
  const tree = () =>
    split("row", [leaf("g1", ["a", "b", "c"], "b"), leaf("g2", ["d"])], [0.5, 0.5]);
  const order = (t: DockTree | null, g: string) => t && leavesOf(t).find((l) => l.id === g)?.tabs;

  it("left and right make a reorder in the group with the planner's own index", () => {
    const t = tree();
    const left = shownTabStep(t, "g1", -1);
    expect(left).toEqual({ panelId: "b", drop: { k: "tab", group: "g1", index: 0 } });
    expect(order(planTab(t, "b", "g1", 0), "g1")).toEqual(["b", "a", "c"]);
    const right = shownTabStep(t, "g1", 1);
    expect(right).toEqual({ panelId: "b", drop: { k: "tab", group: "g1", index: 2 } });
    expect(order(planTab(t, "b", "g1", 2), "g1")).toEqual(["a", "c", "b"]);
  });

  it("is null at either end, for a lone tab, and for a group not in the tree", () => {
    const first = split("row", [leaf("g1", ["a", "b"], "a"), leaf("g2", ["d"])], [0.5, 0.5]);
    expect(shownTabStep(first, "g1", -1)).toBeNull();
    expect(shownTabStep(first, "g1", 1)).not.toBeNull();
    const last = split("row", [leaf("g1", ["a", "b"], "b"), leaf("g2", ["d"])], [0.5, 0.5]);
    expect(shownTabStep(last, "g1", 1)).toBeNull();
    expect(shownTabStep(last, "g1", -1)).not.toBeNull();
    expect(shownTabStep(tree(), "g2", -1)).toBeNull();
    expect(shownTabStep(tree(), "g2", 1)).toBeNull();
    expect(shownTabStep(tree(), "nope", 1)).toBeNull();
  });
});
