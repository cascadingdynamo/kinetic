/* The seam planner, ported from the dock prototype (spikes/dock-option-a/index.html, <tree-core>,
   lines 777–915). The first part is every check(...) of spikes/dock-option-a/test-tree.cjs, with
   the same names and expected shapes; the prototype lays out without a gap, so those cases use
   gap 0 and the prototype's 60 px minimum. The rest is new: the gap, per-panel minimums, the
   result words, and a speed budget. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { t, userText } from "../../src/shared/strings/index.js";
import {
  type DockLeaf,
  type DockSplit,
  type DockTree,
  type Floor,
  floorsFor,
  groupOf,
  layoutRects,
  leavesOf,
  type MinOf,
  type Rect,
  removePanel,
  shape,
} from "../../src/ui/layout/dock-tree.js";
import { describe as describeDrop, menuLabel } from "../../src/ui/layout/drop-words.js";
import {
  bestSpan,
  type Cand,
  cellRects,
  type Drop,
  type Line,
  newSel,
  nextSel,
  type PlanResult,
  planSplit,
  planTab,
  reach,
  seamLines,
  slotShare,
} from "../../src/ui/layout/seams.js";
import { RELATIVE_COST_HANG_MS, relativeCost } from "./helpers/relative-time.js";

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

const R: Rect = { x: 0, y: 0, w: 1000, h: 600 };
/** The prototype's one rule: 60 px for every panel, on both axes. */
const MIN60 = (): Floor => ({ width: 60, height: 60 });
/** The prototype has no gap. */
const G0 = 0;

const sizes = (n: DockTree): string =>
  n.t === "leaf"
    ? n.tabs.join("+")
    : `${n.dir}{${n.kids.map((k, i) => `${sizes(k)}:${(n.sizes[i] as number).toFixed(3)}`).join(" ")}}`;

const lineAt = (tree: DockTree, o: "h" | "v", pos: number, area = R, gap = G0): Line | undefined =>
  seamLines(tree, area, gap).find((l) => l.o === o && Math.abs(l.pos - pos) < 1);

/** Slide along a line through pointer positions qs (first = where it entered), like the UI does. */
function seam(tree: DockTree, pid: string, o: "h" | "v", pos: number, ...qs: number[]): string {
  const L = lineAt(tree, o, pos);
  if (!L) return "no line";
  const seg = (q: number) => {
    let k = 0;
    while (k < L.ticks.length - 2 && q >= (L.ticks[k + 1] as number)) k++;
    return k;
  };
  let sel = newSel(seg(qs[0] as number));
  for (const q of qs) sel = nextSel(sel, seg(q));
  const ev = (c: Cand) => planSplit(tree, pid, c, "nX", R, G0, MIN60);
  if (L.cands.some((c) => c.s === sel.lo && c.e === sel.hi && ev(c).noop)) return "HOME(noop)";
  const b = bestSpan(L, sel.anchor, sel.lo, sel.hi, ev);
  return b?.plan ? shape(b.plan) : "none";
}

describe("test-tree.cjs: (a) Edit, Inspector onto Preview as a tab", () => {
  it("tab drop", () => {
    const p = planTab(edit(), "inspector", "g1", 1) as DockTree;
    expect(shape(p)).toBe("col(row([problems]|[preview,inspector])|[timeline])");
    // the prototype logs these sizes: Inspector's share goes to Preview, its only neighbour on
    // that side, and to nothing else
    expect(sizes(p)).toBe("col{row{problems:0.200 preview+inspector:0.800}:0.700 timeline:0.300}");
  });
});

describe("test-tree.cjs: strict rule, the span runs from the entry segment to the segment under the pointer", () => {
  const sel = (...qs: number[]) =>
    qs.slice(1).reduce((s, q) => nextSel(s, q), newSel(qs[0] as number));
  const plain = (s: ReturnType<typeof newSel>) =>
    JSON.stringify({ anchor: s.anchor, lo: s.lo, hi: s.hi });
  it("enter 1, slide to 2", () => {
    expect(plain(sel(1, 2))).toBe('{"anchor":1,"lo":1,"hi":2}');
  });
  it("enter 1, slide to 2, then to 0: no memory of 2", () => {
    expect(plain(sel(1, 2, 0))).toBe('{"anchor":1,"lo":0,"hi":1}');
  });
  it("enter 1, 2, back to 1", () => {
    expect(plain(sel(1, 2, 1))).toBe('{"anchor":1,"lo":1,"hi":1}');
  });
  it("keeps the pointer side it was given", () => {
    expect(nextSel(newSel(1, -1), 2).side).toBe(-1);
  });
});

describe("test-tree.cjs: key, Edit, Timeline to the seam under Preview, slide right, slide left", () => {
  const yTop = 600 * 0.7;
  it("under Preview only", () => {
    expect(seam(edit(), "timeline", "h", yTop, 500, 500)).toBe(
      "row([problems]|col([preview]|[timeline])|[inspector])",
    );
  });
  it("slide right: Preview+Inspector", () => {
    expect(seam(edit(), "timeline", "h", yTop, 500, 900)).toBe(
      "row([problems]|col(row([preview]|[inspector])|[timeline]))",
    );
  });
  it("slide right, then left past the entry: Problems+Preview (no jump to full)", () => {
    expect(seam(edit(), "timeline", "h", yTop, 500, 900, 500, 100)).toBe(
      "row(col(row([problems]|[preview])|[timeline])|[inspector])",
    );
  });
  it("slide right then back: shrinks to Preview", () => {
    expect(seam(edit(), "timeline", "h", yTop, 500, 900, 500)).toBe(
      "row([problems]|col([preview]|[timeline])|[inspector])",
    );
  });
  it("slide left only: Problems+Preview", () => {
    expect(seam(edit(), "timeline", "h", yTop, 500, 100)).toBe(
      "row(col(row([problems]|[preview])|[timeline])|[inspector])",
    );
  });
  it("enter at one end, slide to the other: full width = today = home", () => {
    expect(seam(edit(), "timeline", "h", yTop, 100, 500, 900)).toBe("HOME(noop)");
  });
});

describe("test-tree.cjs: (b) start, Timeline tabbed with Inspector; bottom dock edge", () => {
  it("under Preview only", () => {
    expect(seam(bStart(), "timeline", "h", 600, 500, 500)).toBe(
      "row([problems]|col([preview]|[timeline])|[inspector])",
    );
  });
  it("slide right: 2 of 3", () => {
    expect(seam(bStart(), "timeline", "h", 600, 500, 900)).toBe(
      "row([problems]|col(row([preview]|[inspector])|[timeline]))",
    );
  });
  it("enter under Problems, slide to Inspector: full width", () => {
    expect(seam(bStart(), "timeline", "h", 600, 150, 500, 900)).toBe(
      "col(row([problems]|[preview]|[inspector])|[timeline])",
    );
  });
  it("enter under Inspector, slide to Problems: full width", () => {
    expect(seam(bStart(), "timeline", "h", 600, 900, 500, 50)).toBe(
      "col(row([problems]|[preview]|[inspector])|[timeline])",
    );
  });
  it("enter under Preview, right, then far left: Problems+Preview", () => {
    expect(seam(bStart(), "timeline", "h", 600, 500, 900, 500, 50)).toBe(
      "row(col(row([problems]|[preview])|[timeline])|[inspector])",
    );
  });
  it("right, back: Preview only", () => {
    expect(seam(bStart(), "timeline", "h", 600, 500, 900, 500)).toBe(
      "row([problems]|col([preview]|[timeline])|[inspector])",
    );
  });
  it("enter under Problems, slide right: Problems+Preview", () => {
    expect(seam(bStart(), "timeline", "h", 600, 150, 500)).toBe(
      "row(col(row([problems]|[preview])|[timeline])|[inspector])",
    );
  });
});

describe("test-tree.cjs: the slot opens right at the seam it grows from", () => {
  const yTop = 600 * 0.7;
  const slotOf = (tree: DockTree, pid: string, o: "h" | "v", pos: number, s: number, e: number) => {
    const L = lineAt(tree, o, pos) as Line;
    const c = L.cands.find((cc) => cc.s === s && cc.e === e) as Cand;
    const p = planSplit(tree, pid, c, "nX", R, G0, MIN60);
    if (!p.plan) throw new Error("no plan");
    return layoutRects(p.plan, R, G0, floorsFor(p.plan, MIN60, G0)).get(p.newId) as Rect;
  };
  it("Edit: Timeline under Preview+Inspector: slot top is on the seam, Timeline keeps its height", () => {
    const a = slotOf(edit(), "timeline", "h", yTop, 1, 2);
    expect([a.y, a.y + a.h].map(Math.round).join()).toBe("420,600");
  });
  it("Edit: Inspector under Preview: slot bottom is on the seam (opens into Preview)", () => {
    const b = slotOf(edit(), "inspector", "h", yTop, 1, 1);
    expect(String(Math.round(b.y + b.h))).toBe("420");
  });
  it("(b): bottom edge: slot bottom is the dock edge", () => {
    const c = slotOf(bStart(), "timeline", "h", 600, 1, 2);
    expect(String(Math.round(c.y + c.h))).toBe("600");
  });
});

describe("test-tree.cjs: (c) Edit, Problems to the right dock edge, slide down", () => {
  it("right of Inspector only", () => {
    expect(seam(edit(), "problems", "v", 1000, 200, 200)).toBe(
      "col(row([preview]|[inspector]|[problems])|[timeline])",
    );
  });
  it("right of Timeline only", () => {
    expect(seam(edit(), "problems", "v", 1000, 500, 500)).toBe(
      "col(row([preview]|[inspector])|row([timeline]|[problems]))",
    );
  });
  it("slide down: full height", () => {
    expect(seam(edit(), "problems", "v", 1000, 200, 550)).toBe(
      "row(col(row([preview]|[inspector])|[timeline])|[problems])",
    );
  });
  it("the full-height column keeps the layout beside it and takes 24 %", () => {
    // the prototype logs these; the column's slot is the fixed full-height share
    const L = lineAt(edit(), "v", 1000) as Line;
    const b = bestSpan(L, 0, 0, 1, (c) => planSplit(edit(), "problems", c, "nX", R, G0, MIN60));
    const plan = b?.plan as DockTree;
    expect(sizes(plan)).toBe(
      "row{col{row{preview:0.760 inspector:0.240}:0.700 timeline:0.300}:0.760 problems:0.240}",
    );
    const rr = layoutRects(plan, R, G0);
    expect(
      Object.fromEntries([...rr].map(([k, v]) => [k, [v.x, v.y, v.w, v.h].map(Math.round)])),
    ).toEqual({
      g1: [0, 0, 578, 420],
      g3: [578, 0, 182, 420],
      g4: [0, 420, 760, 180],
      g2: [760, 0, 240, 600],
    });
  });
});

describe("test-tree.cjs: full-height column from either side edge, Edit and Compact", () => {
  for (const [pn, pf] of [
    ["Edit", edit],
    ["Compact", compact],
  ] as const)
    for (const pos of [0, 1000])
      for (const pid of ["problems", "inspector", "timeline"]) {
        const side = pos ? "right" : "left";
        it(`${pn}: ${pid} full height on the ${side}`, () => {
          const t = pf();
          const L = lineAt(t, "v", pos) as Line;
          const c = L.cands.find((cc) => cc.s === 0 && cc.e === L.ticks.length - 2) as Cand;
          const r = planSplit(t, pid, c, "nX", R, G0, MIN60);
          const p = r.plan;
          const edge = p?.t === "split" ? (side === "left" ? p.kids[0] : p.kids.at(-1)) : undefined;
          const ok =
            p?.t === "split" && p.dir === "row" && edge?.t === "leaf" && edge.tabs[0] === pid;
          expect(ok).toBe(true);
        });
      }
});

describe("test-tree.cjs: (d) Compact, Timeline into the Problems/Inspector strip at slot 1", () => {
  it("tab drop", () => {
    const p = planTab(compact(), "timeline", "g2", 1) as DockTree;
    expect(shape(p)).toBe("row([problems,timeline,inspector]|[preview])");
    expect(sizes(p)).toBe("row{problems+timeline+inspector:0.300 preview:0.700}");
  });
});

describe("test-tree.cjs: no-ops and limits", () => {
  it("Inspector to the left of Inspector spot (Pv|In seam) is a no-op", () => {
    expect(seam(edit(), "inspector", "v", 760, 200, 200)).toBe("HOME(noop)");
  });
  it("Edit right edge: Inspector+Timeline only cannot be made -> stays at anchor... ", () => {
    const L = lineAt(edit(), "v", 1000) as Line;
    expect(L.cands.filter((c) => c.s === 0 && c.e === 1).length > 0).toBe(true);
  });
  it("Edit, Preview under Timeline seam (bottom) keeps unrelated sizes", () => {
    const L = lineAt(edit(), "h", 600) as Line;
    const c = L.cands.find((cc) => cc.W.length === 1 && cc.W[0] === "g4") as Cand;
    const p = planSplit(edit(), "preview", c, "nX", R, G0, MIN60);
    expect(sizes(p.plan as DockTree)).toBe(
      "col{row{problems:0.480 inspector:0.520}:0.700 timeline:0.195 preview:0.105}",
    );
  });
  it("a tab drop on the panel's own group is no drop", () => {
    expect(planTab(edit(), "preview", "g1", 0)).toBeNull();
  });
});

describe("test-tree.cjs: the slot opens on the pointer side of the seam when it can", () => {
  const line = () => lineAt(edit(), "v", 200) as Line;
  const ev = (c: Cand) => planSplit(edit(), "timeline", c, "nX", R, G0, MIN60);
  const pick = (side: 1 | -1) => {
    const b = bestSpan(line(), 0, 0, 0, ev, side);
    if (!b?.plan) return "none";
    return `${b.c.side} of ${b.c.W}, slot ${b.dir > 0 ? "right" : "left"}`;
  };
  it("Timeline to the Problems|Preview seam, pointer on the right half", () => {
    expect(pick(1)).toBe("left of g1, slot right");
  });
  it("same seam, pointer on the left half", () => {
    expect(pick(-1)).toBe("right of g2, slot left");
  });
  it("only one side can give the space: the other side is used", () => {
    const Lb = lineAt(edit(), "h", 420) as Line;
    const b = bestSpan(
      Lb,
      1,
      1,
      1,
      (c) => planSplit(edit(), "timeline", c, "nX", R, G0, MIN60),
      -1,
    );
    expect(
      b?.plan ? `${b.c.side} of ${b.c.W}, slot ${b.dir > 0 ? "below" : "above"}` : "none",
    ).toBe("bottom of g1, slot below");
  });
});

/** The prototype's seeded generator (an LCG) and its size jiggle. */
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
const PIDS = ["problems", "preview", "inspector", "timeline"];

describe("test-tree.cjs: invariants over random layouts (seeded)", () => {
  it("every offered slot opens right at its seam (<= 2px): slots off their seam: 0", () => {
    const { rand, jig } = lcg(11);
    let bad = 0;
    let tot = 0;
    let ex = "";
    for (const G of [0, 6]) {
      const A = { x: G / 2, y: G / 2, w: 822 - G, h: 467 - G };
      for (let it = 0; it < 80; it++) {
        let tree: DockTree = (it % 2 ? compact : edit)();
        let uid = 0;
        for (let step = 0; step < 5; step++) {
          if (rand() < 0.5) jig(tree);
          const plans: DockTree[] = [];
          for (const pid of PIDS)
            for (const L of seamLines(tree, A, G))
              for (const c of L.cands) {
                const r = planSplit(tree, pid, c, `n${++uid}`, A, G, MIN60);
                if (!r.plan) continue;
                tot++;
                plans.push(r.plan);
                // the slot's cell (its drawn box plus half the gutter) meets the seam line
                const floors = floorsFor(r.plan, MIN60, G);
                const sr = cellRects(r.plan, A, G, floors).get(r.newId) as Rect;
                const h = L.o === "h";
                const e0 = h ? sr.y : sr.x;
                const e1 = e0 + (h ? sr.h : sr.w);
                const d = Math.min(Math.abs(e0 - L.pos), Math.abs(e1 - L.pos));
                // and the drawn slot touches the bar: at most half a gutter (+ 2 px) from the line
                const dr = layoutRects(r.plan, A, G, floors).get(r.newId) as Rect;
                const f0 = h ? dr.y : dr.x;
                const f1 = f0 + (h ? dr.h : dr.w);
                const dd = Math.min(Math.abs(f0 - L.pos), Math.abs(f1 - L.pos));
                if (d > 2 || dd > G / 2 + 2) {
                  bad++;
                  ex ||= `${pid} ${c.side} of ${c.W} off ${d.toFixed(1)}`;
                }
              }
          if (!plans.length) break;
          tree = plans[Math.floor(rand() * plans.length)] as DockTree;
        }
      }
    }
    expect(tot).toBeGreaterThan(1000);
    expect(`slots off their seam: ${bad} of ${tot} ${ex}`).toBe(
      `slots off their seam: 0 of ${tot} `,
    );
  }, 30_000); // thousands of plans: a slow runner must not time out

  it("track = exactly the segments a slide from the entry point can select: Edit cases", () => {
    const L = lineAt(edit(), "h", 420) as Line;
    const ev = (c: Cand) => planSplit(edit(), "timeline", c, "nX", R, G0, MIN60);
    // Edit, Timeline, enter under Preview: track runs the whole line (full width shows as "stays")
    expect(JSON.stringify(reach(L, 1, ev))).toBe("[true,true,true]");
    // Edit, Problems, right edge from the top row: track runs to the bottom
    const Lr = lineAt(edit(), "v", 1000) as Line;
    expect(
      JSON.stringify(reach(Lr, 0, (c) => planSplit(edit(), "problems", c, "nX", R, G0, MIN60))),
    ).toBe("[true,true]");
  });

  it("track mismatches over random layouts: 0", () => {
    // inside the track every segment is selectable; the first segment past each cap is not
    const { rand, jig } = lcg(5);
    let bad = 0;
    let tot = 0;
    let ex = "";
    for (const G of [0, 4]) {
      const A = { x: G / 2, y: G / 2, w: 822 - G, h: 467 - G };
      for (let it = 0; it < 40; it++) {
        let tree: DockTree = (it % 2 ? compact : edit)();
        let uid = 0;
        for (let step = 0; step < 4; step++) {
          if (rand() < 0.5) jig(tree);
          const plans: DockTree[] = [];
          for (const pid of PIDS) {
            const cache = new Map<Cand, PlanResult>();
            const t = tree;
            const ev = (c: Cand): PlanResult => {
              let r = cache.get(c);
              if (!r) {
                r = planSplit(t, pid, c, `n${++uid}`, A, G, MIN60);
                cache.set(c, r);
              }
              return r;
            };
            for (const L of seamLines(tree, A, G)) {
              const covers = (a: number, k: number) => {
                const lo = Math.min(a, k);
                const hi = Math.max(a, k);
                if (L.cands.some((c) => c.s === lo && c.e === hi && ev(c).noop)) return true;
                const b = bestSpan(L, a, lo, hi, ev);
                return !!b && b.c.s <= k && k <= b.c.e;
              };
              for (let a = 0; a < L.ticks.length - 1; a++) {
                const r = reach(L, a, ev);
                tot++;
                const n = L.ticks.length - 1;
                const want = [...Array(n)].map((_, k) => covers(a, k));
                const ok = r ? JSON.stringify(r) === JSON.stringify(want) : !want.some(Boolean);
                if (!ok) {
                  bad++;
                  ex ||= `${pid} line ${L.o}${L.pos} anchor ${a} reach ${JSON.stringify(r)}`;
                }
              }
              for (const c of L.cands) {
                const r = ev(c);
                if (r.plan) plans.push(r.plan);
              }
            }
          }
          if (!plans.length) break;
          tree = plans[Math.floor(rand() * plans.length)] as DockTree;
        }
      }
    }
    expect(tot).toBeGreaterThan(500);
    expect(`track mismatches: ${bad} of ${tot} ${ex}`).toBe(`track mismatches: 0 of ${tot} `);
  }, 30_000);
});

describe("a plan that meets every minimum lands where it is drawn", () => {
  it("floored == raw for every offered plan whose raw layout meets the minimums (seeded)", () => {
    // Task 4's floors only prop up a group below its minimum; when none is, they must move
    // nothing, or the slot drawn from the raw sizes and the layout loaded would differ. Each
    // plan is checked at the tightest minimum it meets (its smallest box, in whole px), so some
    // group always sits right at its floor.
    const { rand, jig } = lcg(23);
    const A = { x: 0, y: 0, w: 1280, h: 744 };
    const G = 4;
    let checked = 0;
    let worst = 0;
    let ex = "";
    for (let it = 0; it < 40; it++) {
      let tree: DockTree = (it % 2 ? compact : edit)();
      let uid = 0;
      for (let step = 0; step < 4; step++) {
        if (rand() < 0.5) jig(tree);
        const plans: DockTree[] = [];
        for (const pid of PIDS)
          for (const L of seamLines(tree, A, G))
            for (const c of L.cands) {
              const r = planSplit(tree, pid, c, `n${++uid}`, A, G, MIN60);
              if (!r.plan) continue;
              plans.push(r.plan);
              const raw = layoutRects(r.plan, A, G);
              const m = Math.floor(Math.min(...[...raw.values()].map((b) => Math.min(b.w, b.h))));
              const tight = (): Floor => ({ width: m, height: m });
              checked++;
              const floored = layoutRects(r.plan, A, G, floorsFor(r.plan, tight, G));
              for (const [id, b] of raw) {
                const f = floored.get(id) as Rect;
                const d = Math.max(
                  Math.abs(f.x - b.x),
                  Math.abs(f.y - b.y),
                  Math.abs(f.w - b.w),
                  Math.abs(f.h - b.h),
                );
                if (d > worst + 1e-9) {
                  worst = d;
                  ex = `${pid} ${c.side} of ${c.W} at min ${m}: ${id} moved ${d.toFixed(2)} px`;
                }
              }
            }
        if (!plans.length) break;
        tree = plans[Math.floor(rand() * plans.length)] as DockTree;
      }
    }
    expect(checked).toBeGreaterThan(1000);
    expect(`${worst.toFixed(6)} ${ex}`).toBe("0.000000 ");
  }, 30_000);
});

describe("test-tree.cjs: removal collapse keeps orientation", () => {
  it("remove Timeline from Edit", () => {
    expect(shape(removePanel(edit(), "timeline").tree as DockTree)).toBe(
      "row([problems]|[preview]|[inspector])",
    );
  });
  it("remove Preview then Inspector", () => {
    expect(
      shape(
        removePanel(removePanel(edit(), "preview").tree as DockTree, "inspector").tree as DockTree,
      ),
    ).toBe("col([problems]|[timeline])");
  });
});

describe("seamLines", () => {
  it("lists the Edit layout's lines with their ticks", () => {
    const lines = seamLines(edit(), R, G0)
      .map((l) => `${l.o}${l.pos}:${l.ticks.join(",")}`)
      .sort();
    expect(lines).toEqual([
      "h0:0,200,760,1000",
      "h420:0,200,760,1000",
      "h600:0,1000",
      "v0:0,420,600",
      "v1000:0,420,600",
      "v200:0,420",
      "v760:0,420",
    ]);
  });

  it("puts a seam in the middle of the gutter, and the dock edges on the area's edges", () => {
    // dock 1280×744, gap 4 (Task 1's Edit boxes): Checks ends at 253.33, Preview starts at 257.33
    const A = { x: 4, y: 4, w: 1280, h: 744 };
    const t = edit();
    t.kids[0] = split(
      "row",
      [leaf("g2", ["problems"]), leaf("g1", ["preview"]), leaf("g3", ["inspector"])],
      [256 / 1280, 717 / 1280, 307 / 1280],
    );
    t.sizes = [521 / 744, 223 / 744];
    const lines = seamLines(t, A, 4);
    const pos = (o: "h" | "v") =>
      lines
        .filter((l) => l.o === o)
        .map((l) => l.pos)
        .sort((a, b) => a - b);
    expect(pos("v")).toEqual([4, 259.5, 977.5, 1284]);
    expect(pos("h")).toEqual([4, 525, 748]);
    // ticks along the middle seam are the same gutter middles
    expect(lineAt(t, "h", 525, A, 4)?.ticks).toEqual([4, 259.5, 977.5, 1284]);
  });

  it("marks a segment live when some candidate covers it", () => {
    const L = lineAt(edit(), "h", 420) as Line;
    expect(L.live).toEqual([true, true, true]);
  });
});

describe("slotShare", () => {
  const cand = (tree: DockTree, o: "h" | "v", pos: number, side: Cand["side"], W: string[]) =>
    (lineAt(tree, o, pos) as Line).cands.find(
      (c) => c.side === side && [...c.W].sort().join() === [...W].sort().join(),
    ) as Cand;
  it("fills exactly the space the dragged panel leaves past the seam", () => {
    const base = removePanel(edit(), "timeline").tree as DockTree;
    const c = cand(edit(), "h", 420, "bottom", ["g1"]);
    expect(slotShare(base, ["g1"], c, R, G0)).toBeCloseTo(180 / 600, 9);
  });
  it("otherwise opens into the groups at a fixed share: 35 % next to some panels", () => {
    const base = removePanel(edit(), "inspector").tree as DockTree;
    const c = cand(edit(), "h", 420, "bottom", ["g1"]);
    expect(slotShare(base, ["g1"], c, R, G0)).toBe(0.35);
  });
  it("30 % for a full-width row, 24 % for a full-height column", () => {
    const base = removePanel(edit(), "problems").tree as DockTree;
    const all = leavesOf(base).map((l) => l.id);
    expect(
      slotShare(
        base,
        all,
        cand(
          edit(),
          "h",
          600,
          "bottom",
          leavesOf(edit()).map((l) => l.id),
        ),
        R,
        G0,
      ),
    ).toBe(0.3);
    expect(
      slotShare(
        base,
        all,
        cand(
          edit(),
          "v",
          1000,
          "right",
          leavesOf(edit()).map((l) => l.id),
        ),
        R,
        G0,
      ),
    ).toBe(0.24);
  });
  it("is clamped so the slot is at least 72 px", () => {
    // Timeline 30 px tall: removing it leaves 30 px past the seam, so the slot takes 72 px
    const t = edit();
    t.sizes = [570 / 600, 30 / 600];
    const base = removePanel(t, "timeline").tree as DockTree;
    const c = cand(t, "h", 570, "bottom", ["g1"]);
    expect(slotShare(base, ["g1"], c, R, G0) * 600).toBeCloseTo(72, 9);
  });
  it("with a gap, the share is of the drawn length, so the slot's edge lands on the seam", () => {
    const A = { x: 0, y: 0, w: 1280, h: 744 };
    const t = edit();
    // the seam under the top row: the middle of the gutter, 521
    const L = lineAt(t, "h", 521, A, 4) as Line;
    expect(L.pos).toBe(521);
    const c = L.cands.find((cc) => cc.side === "bottom" && cc.W.join() === "g1") as Cand;
    const p = planSplit(t, "timeline", c, "nX", A, 4, MIN60);
    if (!p.plan) throw new Error("no plan");
    const cell = cellRects(p.plan, A, 4, floorsFor(p.plan, MIN60, 4)).get(p.newId) as Rect;
    expect(Math.abs(cell.y - L.pos)).toBeLessThanOrEqual(0.5);
  });
});

describe("planSplit: per-panel minimum sizes", () => {
  const minInspector200 = (pid: string): Floor =>
    pid === "inspector" ? { width: 200, height: 60 } : { width: 60, height: 60 };
  const right = (tree: DockTree, area: Rect, gap: number) =>
    seamLines(tree, area, gap).find((l) => l.o === "v" && l.pos === area.x + area.w) as Line;

  it("a drop that would squeeze a 200 px panel is off, and one that doesn't is offered", () => {
    // Edit, Problems as a column right of Inspector only: Inspector (240 wide) gives up 35 %
    const t = edit();
    const L = right(t, R, G0);
    const c = L.cands.find((cc) => cc.W.join() === "g3") as Cand;
    expect(planSplit(t, "problems", c, "nX", R, G0, MIN60).plan).not.toBeNull();
    const r = planSplit(t, "problems", c, "nX", R, G0, minInspector200);
    expect(r.plan).toBeNull();
    expect(r.off).toBe(true);
    // right of Timeline only: Inspector keeps its width, so it is offered
    const c2 = L.cands.find((cc) => cc.W.join() === "g4") as Cand;
    expect(planSplit(t, "problems", c2, "nX", R, G0, minInspector200).plan).not.toBeNull();
  });

  it("a group's minimum is the largest of its tabs'", () => {
    // Compact: Problems and Inspector share g2 (300 wide); Timeline left of g2 takes 35 % of it
    const t = compact();
    const L = seamLines(t, R, G0).find((l) => l.o === "v" && l.pos === 0) as Line;
    const c = L.cands.find((cc) => cc.W.join() === "g2") as Cand;
    expect(planSplit(t, "timeline", c, "nX", R, G0, MIN60).plan).not.toBeNull();
    expect(planSplit(t, "timeline", c, "nX", R, G0, minInspector200).off).toBe(true);
  });

  it("the dragged panel's own minimum counts for its slot", () => {
    const t = edit();
    const L = right(t, R, G0);
    const c = L.cands.find((cc) => cc.W.join() === "g3") as Cand; // a 35 % slot of 240 = 84 px
    const big = (pid: string): Floor =>
      pid === "problems" ? { width: 100, height: 60 } : { width: 60, height: 60 };
    expect(planSplit(t, "problems", c, "nX", R, G0, big).off).toBe(true);
  });

  it("is compared with the drawn box, net of the gap", () => {
    // dock 1000 wide, gap 4. Right of Inspector only: Inspector's drawn width after the drop
    // decides. Find the min that just fits, then one px more is refused.
    const t = edit();
    const A = { x: 0, y: 0, w: 1000, h: 600 };
    const L = right(t, A, 4);
    const c = L.cands.find((cc) => cc.W.join() === "g3") as Cand;
    const ok = planSplit(t, "problems", c, "nX", A, 4, MIN60);
    const plan = ok.plan as DockTree;
    const drawn = (layoutRects(plan, A, 4).get("g3") as Rect).w;
    const at =
      (w: number) =>
      (pid: string): Floor =>
        pid === "inspector" ? { width: w, height: 60 } : { width: 60, height: 60 };
    expect(planSplit(t, "problems", c, "nX", A, 4, at(Math.floor(drawn))).plan).not.toBeNull();
    expect(planSplit(t, "problems", c, "nX", A, 4, at(Math.floor(drawn) + 1)).off).toBe(true);
  });

  it("is kept when today's layout is already that tight (a small window)", () => {
    // a 300 px wide dock: Problems is 60 px today; every plan that keeps it at least that wide
    // is still offered, though Inspector's 200 px minimum can't be met now either
    const A = { x: 0, y: 0, w: 300, h: 600 };
    const t = edit();
    const today = layoutRects(t, A, 0);
    expect((today.get("g3") as Rect).w).toBeLessThan(200);
    const minOf = (pid: string): Floor =>
      pid === "inspector" ? { width: 200, height: 60 } : { width: 60, height: 60 };
    const L = seamLines(t, A, 0).find((l) => l.o === "h" && l.pos === 600) as Line;
    const c = L.cands.find((cc) => cc.W.join() === "g4") as Cand;
    expect(planSplit(t, "preview", c, "nX", A, 0, minOf).plan).not.toBeNull();
  });

  it("the slot and the drop come from the same planned tree, laid out with its floors", () => {
    const A = { x: 0, y: 0, w: 1280, h: 744 };
    const t = edit();
    for (const L of seamLines(t, A, 4))
      for (const c of L.cands) {
        const r = planSplit(t, "timeline", c, "nX", A, 4, MIN60);
        if (!r.plan) continue;
        const floors = floorsFor(r.plan, MIN60, 4);
        // every group of the plan is drawn at or above its minimum
        for (const [, box] of layoutRects(r.plan, A, 4, floors)) {
          expect(box.w).toBeGreaterThanOrEqual(60 - 1e-9);
          expect(box.h).toBeGreaterThanOrEqual(60 - 1e-9);
        }
      }
  });
});

describe("planSplit: thresholds", () => {
  const under = (dy: number, a?: number) => {
    // Edit, Inspector under Preview: the slot opens into Preview, its bottom edge on y 420
    const L = lineAt(edit(), "h", 420) as Line;
    const c = L.cands.find((cc) => cc.side === "bottom" && cc.W.join() === "g1") as Cand;
    return planSplit(
      edit(),
      "inspector",
      { ...c, pos: c.pos + dy, ...(a !== undefined ? { a } : {}) },
      "nX",
      R,
      G0,
      MIN60,
    );
  };
  it("a slot up to 2 px off its seam is offered; more is off", () => {
    expect(under(0).plan).not.toBeNull();
    expect(under(1.5).plan).not.toBeNull();
    expect(under(2.5).off).toBe(true);
  });
  it("a slot must overlap the bar by 8 px along the seam", () => {
    // Preview's slot runs x 200..760: a bar from 751 overlaps it 9 px, from 753 only 7 px
    expect(under(0, 751).plan).not.toBeNull();
    expect(under(0, 753).off).toBe(true);
  });
  it("today's tightness is allowed 0.5 px more, no further", () => {
    // Problems as a column right of Inspector only: Inspector is drawn narrower. Timeline is
    // 10 px short of its minimum height today and after; Inspector's minimum width is set
    // 10.4 px (allowed) or 10.6 px (refused) above its new width.
    const t = edit();
    const L = seamLines(t, R, G0).find((l) => l.o === "v" && l.pos === 1000) as Line;
    const c = L.cands.find((cc) => cc.W.join() === "g3") as Cand;
    const plan = planSplit(t, "problems", c, "nX", R, G0, MIN60).plan as DockTree;
    const iw = (layoutRects(plan, R, G0).get("g3") as Rect).w;
    const th = (layoutRects(t, R, G0).get("g4") as Rect).h;
    const at =
      (over: number) =>
      (pid: string): Floor =>
        pid === "inspector"
          ? { width: iw + over, height: 60 }
          : pid === "timeline"
            ? { width: 60, height: th + 10 }
            : { width: 60, height: 60 };
    expect(planSplit(edit(), "problems", c, "nX", R, G0, at(10.4)).plan).not.toBeNull();
    expect(planSplit(edit(), "problems", c, "nX", R, G0, at(10.6)).off).toBe(true);
  });
  it("among equal spans, the innermost node (fewest groups) wins", () => {
    // Edit, Inspector on the seam under the top row, the whole width: the top row's bottom
    // (3 groups) and Timeline's top (1 group) cover the same segments
    const L = lineAt(edit(), "h", 420) as Line;
    const ev = (c: Cand) => planSplit(edit(), "inspector", c, "nX", R, G0, MIN60);
    const b = bestSpan(L, 0, 0, 2, ev);
    expect(b?.c.side).toBe("top");
    expect(b?.c.W).toEqual(["g4"]);
  });
  it("the slot share is measured on the base tree laid out with its floors", () => {
    // col[row, T, U]; T leaves 60 px past the seam under the row, but U's 300 px minimum takes
    // that space back where the plan lands, so the slot opens into Preview at 35 % (105 px)
    const t = split(
      "col",
      [
        split("row", [
          leaf("g2", ["problems"]),
          leaf("g1", ["preview"]),
          leaf("g3", ["inspector"]),
        ]),
        leaf("g4", ["timeline"]),
        leaf("g5", ["u"]),
      ],
      [0.5, 0.2, 0.3],
    );
    const minOf = (pid: string): Floor =>
      pid === "u" ? { width: 60, height: 300 } : { width: 60, height: 60 };
    const L = lineAt(t, "h", 300) as Line;
    const c = L.cands.find((cc) => cc.side === "bottom" && cc.W.join() === "g1") as Cand;
    const r = planSplit(t, "timeline", c, "nX", R, G0, minOf);
    if (!r.plan) throw new Error("no plan");
    const slot = layoutRects(r.plan, R, G0, floorsFor(r.plan, minOf, G0)).get(r.newId) as Rect;
    expect(slot.h).toBeCloseTo(105, 9);
  });
});

describe("planSplit: its cache", () => {
  const sig = (r: PlanResult) =>
    r.plan ? `${shape(r.plan)} ${sizes(r.plan)} ${r.newId} ${r.dir}` : `none ${r.noop} ${r.off}`;
  /** Every candidate for every panel, on `shared` (whose cache may hold other keys) and on a
      fresh copy of it (a cold cache): the answers must agree. */
  const agree = (shared: DockTree, area: Rect, gap: number, minOf: MinOf) => {
    let n = 0;
    let differ = 0;
    for (const pid of PIDS)
      for (const L of seamLines(shared, area, gap))
        for (const c of L.cands) {
          n++;
          const a = planSplit(shared, pid, c, "nX", area, gap, minOf);
          const b = planSplit(structuredClone(shared), pid, c, "nX", area, gap, minOf);
          if (sig(a) !== sig(b)) differ++;
        }
    return { n, differ };
  };
  const A = { x: 0, y: 0, w: 520, h: 400 };
  const small = (): Floor => ({ width: 60, height: 60 });
  const big = (): Floor => ({ width: 150, height: 120 });

  it("keys on minOf: one tree planned with two minimums gives each its own answers", () => {
    const t = edit();
    const offered = (m: MinOf) =>
      seamLines(t, A, 4)
        .flatMap((L) => L.cands)
        .filter((c) => planSplit(t, "timeline", c, "nX", A, 4, m).plan).length;
    expect(offered(small)).not.toBe(offered(big)); // the case tells them apart
    for (const m of [small, big, small]) expect(agree(t, A, 4, m).differ).toBe(0);
  });

  it("keys on the gap and the area", () => {
    const t = compact();
    const low = { ...A, h: 200 };
    const answers = (area: Rect) =>
      PIDS.flatMap((pid) =>
        seamLines(t, A, 24).flatMap((L) =>
          L.cands.map((c) => sig(planSplit(structuredClone(t), pid, c, "nX", area, 24, big))),
        ),
      ).join("\n");
    expect(answers(low)).not.toBe(answers(A)); // the case tells the two heights apart
    for (const [area, gap] of [
      [A, 0],
      [A, 24],
      [{ ...A, w: 900 }, 24],
      [low, 24],
      [A, 24],
      [A, 0],
    ] as const)
      expect(agree(t, area, gap, big).differ).toBe(0);
  });

  it("refuses a tree changed in place after it was planned on", () => {
    const t = edit();
    const L = lineAt(t, "h", 420) as Line;
    planSplit(t, "timeline", L.cands[0] as Cand, "nX", R, G0, MIN60);
    (t.kids[0] as DockSplit).sizes = [0.3, 0.4, 0.3];
    expect(() => planSplit(t, "timeline", L.cands[0] as Cand, "nX", R, G0, MIN60)).toThrow(
      /changed in place/,
    );
  });

  it("never changes the trees it is given", () => {
    const deepFreeze = <T>(o: T): T => {
      if (o && typeof o === "object") {
        for (const v of Object.values(o)) deepFreeze(v);
        Object.freeze(o);
      }
      return o;
    };
    for (const t of [edit(), compact(), bStart()].map(deepFreeze)) {
      for (const L of seamLines(t, R, 4))
        for (const c of L.cands) for (const pid of PIDS) planSplit(t, pid, c, "nX", R, 4, MIN60);
      for (const l of leavesOf(t)) planTab(t, "timeline", l.id, 0);
    }
  });
});

describe("planTab", () => {
  it("inserts at the index and makes the panel active", () => {
    const p = planTab(compact(), "timeline", "g2", 0) as DockTree;
    const g = groupOf(p, "timeline") as DockLeaf;
    expect(g.tabs).toEqual(["timeline", "problems", "inspector"]);
    expect(g.active).toBe("timeline");
  });
  it("is null for an unknown group", () => {
    expect(planTab(edit(), "timeline", "nope", 0)).toBeNull();
  });
  it("reorders within the panel's own group, the index counting the tabs without it", () => {
    const first = planTab(compact(), "inspector", "g2", 0) as DockTree;
    expect((groupOf(first, "inspector") as DockLeaf).tabs).toEqual(["inspector", "problems"]);
    expect((groupOf(first, "inspector") as DockLeaf).active).toBe("inspector");
    expect(shape(first)).toBe(shape(compact()).replace("problems,inspector", "inspector,problems"));
    const last = planTab(compact(), "problems", "g2", 1) as DockTree;
    expect((groupOf(last, "problems") as DockLeaf).tabs).toEqual(["inspector", "problems"]);
    // the sizes and every other group stay as they are
    expect(leavesOf(last).map((l) => l.id)).toEqual(leavesOf(compact()).map((l) => l.id));
  });
  it("is null where the panel already is, and for a lone panel's own group", () => {
    expect(planTab(compact(), "inspector", "g2", 1)).toBeNull();
    expect(planTab(compact(), "inspector", "g2", 5)).toBeNull(); // clamped: still last
    expect(planTab(compact(), "problems", "g2", 0)).toBeNull();
    expect(planTab(edit(), "preview", "g1", 1)).toBeNull();
  });
});

describe("describe and menuLabel: the result words", () => {
  const TITLES: Record<string, string> = {
    problems: "Problems",
    preview: "Preview",
    inspector: "Inspector",
    timeline: "Timeline",
  };
  const titleOf = (id: string) => TITLES[id] ?? id;
  const splitDrop = (
    tree: DockTree,
    pid: string,
    o: "h" | "v",
    pos: number,
    W: string[],
    side: Cand["side"],
  ): Drop => {
    const L = lineAt(tree, o, pos) as Line;
    const c = L.cands.find(
      (cc) => cc.side === side && [...cc.W].sort().join() === [...W].sort().join(),
    ) as Cand;
    const r = planSplit(tree, pid, c, "nX", R, G0, MIN60);
    if (!r.plan) throw new Error("no plan");
    return { k: "split", plan: r.plan, newId: r.newId, cand: c };
  };

  it("a tab drop: Timeline is now a tab with Preview", () => {
    const drop: Drop = { k: "tab", group: "g1", index: 1 };
    expect(describeDrop(edit(), "timeline", drop, titleOf)).toBe(
      "Timeline is now a tab with Preview",
    );
  });
  it("a tab drop into a group of two lists both", () => {
    const drop: Drop = { k: "tab", group: "g2", index: 1 };
    expect(describeDrop(compact(), "timeline", drop, titleOf)).toBe(
      "Timeline is now a tab with Problems and Inspector",
    );
  });
  it("Timeline now sits under Preview and Inspector", () => {
    const d = splitDrop(edit(), "timeline", "h", 420, ["g1", "g3"], "bottom");
    expect(describeDrop(edit(), "timeline", d, titleOf)).toBe(
      "Timeline now sits under Preview and Inspector",
    );
    expect(menuLabel(edit(), "timeline", d, titleOf)).toBe("Under Preview and Inspector");
  });
  it("Problems is now down the right side (the move menu's words)", () => {
    const d = splitDrop(edit(), "problems", "v", 1000, ["g1", "g2", "g3", "g4"], "right");
    expect(describeDrop(edit(), "problems", d, titleOf)).toBe(
      "Problems is now down the right side",
    );
    expect(menuLabel(edit(), "problems", d, titleOf)).toBe("Down the Right Side");
  });
  it("Timeline is now across the bottom (the move menu's words)", () => {
    const d = splitDrop(bStart(), "timeline", "h", 600, ["g1", "g2", "g3"], "bottom");
    expect(describeDrop(bStart(), "timeline", d, titleOf)).toBe(
      "Timeline is now across the bottom",
    );
    expect(menuLabel(bStart(), "timeline", d, titleOf)).toBe("Across the Bottom");
  });
  it("across the top, down the left side: each spoken place is the menu's place", () => {
    for (const side of ["top", "bottom", "left", "right"] as const) {
      const said = t(`layout.drop.${side}`, { panel: userText("Timeline") });
      const menu = t(`layout.place.${side}`);
      expect(said).toBe(`Timeline is now ${menu.toLowerCase()}`);
    }
  });
  it("Left of Preview, Above Preview, Right of Preview, Under Preview", () => {
    const left = splitDrop(edit(), "timeline", "v", 200, ["g1"], "left");
    expect(menuLabel(edit(), "timeline", left, titleOf)).toBe("Left of Preview");
    expect(describeDrop(edit(), "timeline", left, titleOf)).toBe(
      "Timeline now sits left of Preview",
    );
    const above = splitDrop(edit(), "timeline", "h", 0, ["g1"], "top");
    expect(menuLabel(edit(), "timeline", above, titleOf)).toBe("Above Preview");
    const rightOf = splitDrop(edit(), "problems", "v", 760, ["g1"], "right");
    expect(menuLabel(edit(), "problems", rightOf, titleOf)).toBe("Right of Preview");
    const under = splitDrop(edit(), "inspector", "h", 420, ["g1"], "bottom");
    expect(menuLabel(edit(), "inspector", under, titleOf)).toBe("Under Preview");
    expect(describeDrop(edit(), "inspector", under, titleOf)).toBe(
      "Inspector now sits under Preview",
    );
  });
  it("names a group by its active panel", () => {
    const d = splitDrop(compact(), "timeline", "h", 0, ["g2"], "top");
    expect(menuLabel(compact(), "timeline", d, titleOf)).toBe("Above Problems");
  });
  it("a reorder in the panel's own group names its new place", () => {
    const d = (index: number): Drop => ({ k: "tab", group: "g2", index });
    expect(describeDrop(compact(), "inspector", d(0), titleOf)).toBe(
      "Inspector is now the first tab",
    );
    expect(describeDrop(compact(), "problems", d(1), titleOf)).toBe(
      "Problems is now after Inspector",
    );
    expect(menuLabel(compact(), "inspector", d(0), titleOf)).toBe("First Tab");
    expect(menuLabel(compact(), "problems", d(1), titleOf)).toBe("After Inspector");
  });
  it("tab slots: First Tab, After <tab>", () => {
    expect(menuLabel(compact(), "timeline", { k: "tab", group: "g2", index: 0 }, titleOf)).toBe(
      "First Tab",
    );
    expect(menuLabel(compact(), "timeline", { k: "tab", group: "g2", index: 1 }, titleOf)).toBe(
      "After Problems",
    );
    expect(menuLabel(compact(), "timeline", { k: "tab", group: "g2", index: 2 }, titleOf)).toBe(
      "After Inspector",
    );
  });
});

/**
 * A drag's planning may cost at most this many calibration loops (helpers/relative-time.ts).
 * Measured, one drag costs 1.44 (Windows CI), 1.50 (Linux CI) and 1.0 to 1.84 on a Steam Deck
 * under 24 busy loops (the first measure in a process reads highest); about 20 ms, a frame is
 * 16 ms. 2.5 leaves 1.36 times the worst of those. Each run logs its figure.
 */
const DRAG_BUDGET_LOOPS = 2.5;
/** The slowdown the measure must see, and the least ratio of the two costs that counts as seeing
    it: 3 drags measured 2.0 to 3.6 times one drag on the Deck under 24 busy loops (2.65 on Linux
    CI, 2.91 on Windows CI), not 3. */
const SLOWDOWN = 3;
const SLOWDOWN_SEEN = 1.6;

describe("speed", { timeout: RELATIVE_COST_HANG_MS }, () => {
  // 12 groups: four columns of three
  const build = () => {
    let n = 0;
    const g = () => leaf(`g${++n}`, [`p${n}`]);
    return split(
      "row",
      [0, 1, 2, 3].map(() => split("col", [g(), g(), g()])),
    );
  };
  const A = { x: 0, y: 0, w: 2259, h: 1271 };
  let count = 0;
  /** One drag: every candidate planned once (the drag's own cache), then every track's reach
      and best span. The tree is new each round, so the planner's per-tree cache starts cold, as
      at pick-up; building it is setup, not timed. */
  const drag = (tree: ReturnType<typeof build>) => {
    const lines = seamLines(tree, A, 4);
    const cache = new Map<Cand, PlanResult>();
    const ev = (c: Cand): PlanResult => {
      let r = cache.get(c);
      if (!r) {
        r = planSplit(tree, "p6", c, "nX", A, 4, MIN60);
        cache.set(c, r);
      }
      return r;
    };
    count = 0;
    for (const L of lines)
      for (const c of L.cands) {
        ev(c);
        count++;
      }
    for (const L of lines)
      for (let a = 0; a < L.ticks.length - 1; a++) {
        reach(L, a, ev);
        bestSpan(L, a, 0, L.ticks.length - 2, ev, 1);
      }
  };
  /** The cost in calibration loops, logged once so every CI run shows the machine's figure. */
  const costOf = <T>(label: string, setup: () => T, work: (prepared: T) => void) => {
    const cost = relativeCost(setup, work);
    console.log(`seam planner (${label}): ${cost.toFixed(2)} calibration loops`);
    return cost;
  };

  it("evaluates every candidate and every track of a 12-group dock in one drag's budget", () => {
    expect(leavesOf(build())).toHaveLength(12);
    // Measured against a calibration loop in this process, not in milliseconds, so a busy
    // machine slows both alike (DRAG_BUDGET_LOOPS says where the bound comes from).
    const cost = costOf("one drag", build, drag);
    expect(count).toBeGreaterThan(50);
    expect(cost, `${cost.toFixed(2)} calibration loops`).toBeLessThan(DRAG_BUDGET_LOOPS);
  });

  it(`the measure sees a planner ${SLOWDOWN} times slower, on any machine`, () => {
    // Both costs come from the same estimator in the same process, so their ratio does not
    // depend on the CPU, as the absolute bound does.
    const one = costOf("one drag", build, drag);
    // each drag on a tree of its own, so each starts as cold as the real one
    const trees = () => Array.from({ length: SLOWDOWN }, build);
    const slow = costOf(`${SLOWDOWN} drags`, trees, (all) => {
      for (const tree of all) drag(tree);
    });
    expect(slow / one, `${slow.toFixed(2)} / ${one.toFixed(2)} loops`).toBeGreaterThan(
      SLOWDOWN_SEEN,
    );
  });
});

describe("seams.ts imports", () => {
  const src = readFileSync(new URL("../../src/ui/layout/seams.ts", import.meta.url), "utf8");
  it("imports only from ./dock-tree.js", () => {
    const imports = [...src.matchAll(/^\s*(?:import|export)\b[^;]*?from\s+["']([^"']+)["']/gms)];
    expect(imports.length).toBeGreaterThan(0);
    for (const m of imports) expect(m[1]).toBe("./dock-tree.js");
    expect(src).not.toMatch(/^\s*import\s*["']/m);
    expect(src).not.toMatch(/\brequire\(|\bimport\(/);
  });
  it("uses no DOM globals", () => {
    const code = src.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, "");
    expect(code).not.toMatch(
      /\b(document|window|globalThis|getComputedStyle|HTMLElement|Element|requestAnimationFrame|navigator|localStorage)\b/,
    );
  });
});
