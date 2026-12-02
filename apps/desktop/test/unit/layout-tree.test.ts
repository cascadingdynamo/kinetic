import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  createBeside,
  isDuplicateSpan,
  removePanel,
  type SerializedLayout,
  type Side,
  spanTarget,
} from "../../src/ui/layout/tree.js";

const FIXTURE = new URL("../fixtures/layout/default-layout.json", import.meta.url);
const fixture = (): SerializedLayout =>
  JSON.parse(readFileSync(FIXTURE, "utf8")) as SerializedLayout;

type Node = SerializedLayout["grid"]["root"];
type Leaf = { views: string[]; activeView?: string; id: string };

const kids = (n: Node): Node[] => n.data as Node[];
const leaf = (n: Node): Leaf => n.data as Leaf;
const viewsOf = (n: Node): string[][] =>
  n.type === "leaf" ? [leaf(n).views] : kids(n).flatMap(viewsOf);
const sizes = (n: Node): number[] => kids(n).map((c) => c.size ?? 0);

describe("removePanel", () => {
  it("removing the only panel of the bottom row promotes the top row to root and flips orientation", () => {
    const j = fixture();
    const out = removePanel(j, "timeline");
    // three columns must stay columns: the top row becomes the root, laid out HORIZONTAL
    expect(out.grid.orientation).toBe("HORIZONTAL");
    expect(out.grid.root.type).toBe("branch");
    expect(viewsOf(out.grid.root)).toEqual([
      ["problems", "assets"],
      ["preview"],
      ["inspector", "code"],
    ]);
    expect(sizes(out.grid.root)).toEqual([350, 700, 350]);
    expect(out.grid.root.size).toBe(900); // a HORIZONTAL root spans the height
    expect(out.panels.timeline).toBeUndefined();
    // pure: the input is untouched
    expect(j).toEqual(fixture());
  });

  it("removing from a 3-leaf branch leaves 2 leaves, sizes rescaled", () => {
    const out = removePanel(fixture(), "preview");
    const top = kids(out.grid.root)[0] as Node;
    expect(viewsOf(top)).toEqual([
      ["problems", "assets"],
      ["inspector", "code"],
    ]);
    expect(sizes(top)).toEqual([700, 700]);
    expect(out.grid.orientation).toBe("VERTICAL");
  });

  it("removing a tab keeps its group and moves the active view", () => {
    const out = removePanel(fixture(), "problems");
    const first = kids(kids(out.grid.root)[0] as Node)[0] as Node;
    expect(leaf(first)).toMatchObject({ views: ["assets"], activeView: "assets", id: "2" });
  });
});

describe("createBeside", () => {
  it("createBeside panel scope inserts a sibling when parent axis matches", () => {
    const out = createBeside(fixture(), "code", "1", "right", "panel");
    expect(out).not.toBeNull();
    const top = kids((out as SerializedLayout).grid.root)[0] as Node;
    expect(viewsOf(top)).toEqual([["problems", "assets"], ["preview"], ["code"], ["inspector"]]);
    // the new column takes half of Preview
    expect(sizes(top)).toEqual([350, 350, 350, 350]);
    expect(out?.activeGroup).toBe(leaf(kids(top)[2] as Node).id);
  });

  it("createBeside wraps a leaf in a new branch when axis differs", () => {
    const out = createBeside(fixture(), "code", "1", "bottom", "panel") as SerializedLayout;
    const top = kids(out.grid.root)[0] as Node;
    const wrap = kids(top)[1] as Node;
    expect(wrap.type).toBe("branch");
    expect(wrap.size).toBe(700);
    expect(viewsOf(wrap)).toEqual([["preview"], ["code"]]);
    expect(out.grid.orientation).toBe("VERTICAL");
  });

  it("createBeside span on Preview bottom = new full-width row between top row and Timeline", () => {
    const out = createBeside(fixture(), "assets", "1", "bottom", "span") as SerializedLayout;
    const rows = kids(out.grid.root);
    expect(rows).toHaveLength(3);
    expect(viewsOf(rows[0] as Node)).toEqual([["problems"], ["preview"], ["inspector", "code"]]);
    expect(viewsOf(rows[1] as Node)).toEqual([["assets"]]);
    expect(viewsOf(rows[2] as Node)).toEqual([["timeline"]]);
    expect(out.grid.orientation).toBe("VERTICAL");
  });

  it("createBeside span at the window's left edge wraps root and sets orientation HORIZONTAL", () => {
    const out = createBeside(fixture(), "code", "2", "left", "span") as SerializedLayout;
    expect(out.grid.orientation).toBe("HORIZONTAL");
    const cols = kids(out.grid.root);
    expect(cols).toHaveLength(2);
    expect(viewsOf(cols[0] as Node)).toEqual([["code"]]);
    expect(viewsOf(cols[1] as Node)).toEqual([
      ["problems", "assets"],
      ["preview"],
      ["inspector"],
      ["timeline"],
    ]);
    expect(out.grid.root.size).toBe(900);
    expect(sizes(out.grid.root).reduce((a, b) => a + b, 0)).toBeCloseTo(1400);
  });

  it("createBeside returns null when the target only held the moved panel", () => {
    expect(createBeside(fixture(), "preview", "1", "left", "panel")).toBeNull();
  });

  it("createBeside beside a root's lone group turns the root to the new axis (no nested branch)", () => {
    // root VERTICAL holding just Preview and Timeline; Timeline to the left of the whole window
    let j = fixture();
    for (const p of ["problems", "assets", "inspector", "code"]) j = removePanel(j, p);
    const out = createBeside(j, "timeline", "1", "left", "span") as SerializedLayout;
    expect(out.grid.orientation).toBe("HORIZONTAL");
    expect(viewsOf(out.grid.root)).toEqual([["timeline"], ["preview"]]);
    expect(kids(out.grid.root).every((c) => c.type === "leaf")).toBe(true);
  });

  it("createBeside span to the window edge works when removing the panel promotes the root", () => {
    // Timeline is the whole bottom row: taking it out promotes the top row to root
    const j = fixture();
    expect(spanTarget(j, "1", "top").depth).toBe(0);
    expect(isDuplicateSpan(j, "1", "top")).toBe(false);
    const out = createBeside(j, "timeline", "1", "top", "span") as SerializedLayout;
    expect(out).not.toBeNull();
    expect(out.grid.orientation).toBe("VERTICAL");
    const rows = kids(out.grid.root);
    expect(viewsOf(rows[0] as Node)).toEqual([["timeline"]]);
    expect(viewsOf(rows[1] as Node)).toEqual([
      ["problems", "assets"],
      ["preview"],
      ["inspector", "code"],
    ]);
    expect(out.grid.root.size).toBe(1400);
  });

  it("createBeside returns null when moving the only panel", () => {
    let j = fixture();
    for (const p of ["problems", "assets", "inspector", "code", "preview"]) j = removePanel(j, p);
    expect(createBeside(j, "timeline", "4", "left", "span")).toBeNull();
  });

  it("createBeside does not change its input", () => {
    const j = fixture();
    createBeside(j, "assets", "1", "bottom", "span");
    expect(j).toEqual(fixture());
  });
});

describe("spans", () => {
  it("isDuplicateSpan true for Timeline bottom (already full width)", () => {
    expect(isDuplicateSpan(fixture(), "4", "bottom")).toBe(true);
  });

  it("isDuplicateSpan false for Preview bottom (the row is wider than Preview)", () => {
    expect(isDuplicateSpan(fixture(), "1", "bottom")).toBe(false);
  });

  it("spanTarget names the panels a span would cover", () => {
    expect(spanTarget(fixture(), "1", "bottom")).toEqual({
      depth: 1,
      panels: ["problems", "preview", "inspector"],
    });
    expect(spanTarget(fixture(), "2", "left").depth).toBe(0);
  });
});

/* ---------- property test ---------- */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function groupIds(n: Node): string[] {
  return n.type === "leaf" ? [leaf(n).id] : kids(n).flatMap(groupIds);
}

/**
 * What is wrong with the tree (empty when it is valid). Plain checks collected into a list, so
 * the property test makes one assertion per step instead of dozens: thousands of expect() calls
 * were most of its cost (about 0.6 s idle, over 5 s on a loaded machine).
 */
function problemsOf(j: SerializedLayout, expectedPanels: string[]): string[] {
  const out: string[] = [];
  const root = j.grid.root;
  if (root.type !== "branch") out.push(`root is a ${root.type}`);
  const rootKids = kids(root);
  // a lone branch under root must have been promoted (else orientation would be wrong)
  if (rootKids.length === 1 && rootKids[0]?.type !== "leaf") out.push("lone branch under root");
  const walk = (n: Node, isRoot: boolean, path: string): void => {
    if (!Number.isFinite(n.size ?? 0)) out.push(`${path}: size ${n.size}`);
    if (!isRoot && !((n.size ?? 0) > 0)) out.push(`${path}: size ${n.size}`);
    if (n.type === "leaf") {
      if (leaf(n).views.length === 0) out.push(`${path}: empty group ${leaf(n).id}`);
      return;
    }
    if (!isRoot && kids(n).length < 2) out.push(`${path}: branch with ${kids(n).length} child`);
    for (const [i, c] of kids(n).entries()) walk(c, false, `${path}/${i}`);
  };
  walk(root, true, "root");
  const all = [...viewsOf(root).flat()].sort();
  const want = [...expectedPanels].sort();
  if (JSON.stringify(all) !== JSON.stringify(want)) out.push(`panels ${all} != ${want}`);
  const ids = groupIds(root);
  if (new Set(ids).size !== ids.length) out.push(`duplicate group ids ${ids}`);
  return out;
}

describe("property", () => {
  it("any removePanel/createBeside sequence keeps a valid alternating tree", () => {
    const SIDES: Side[] = ["left", "right", "top", "bottom"];
    for (let seed = 1; seed <= 200; seed++) {
      const r = rng(seed);
      const pick = <T>(xs: T[]): T => xs[Math.floor(r() * xs.length)] as T;
      let j = fixture();
      let present = viewsOf(j.grid.root).flat();
      for (let step = 0; step < 12; step++) {
        if (r() < 0.2 && present.length > 1) {
          const p = pick(present);
          j = removePanel(j, p);
          present = present.filter((x) => x !== p);
        } else {
          const p = pick(present);
          const g = pick(groupIds(j.grid.root));
          const out = createBeside(j, p, g, pick(SIDES), r() < 0.5 ? "span" : "panel");
          if (out) {
            // the moved panel sits alone, in exactly one leaf
            const holders = viewsOf(out.grid.root).filter((vs) => vs.includes(p));
            expect(holders).toEqual([[p]]);
            j = out;
          }
        }
        const problems = problemsOf(j, present);
        if (problems.length > 0) expect(problems, `seed ${seed}, step ${step}`).toEqual([]);
      }
    }
  });
});

describe("removePanel never leaves an empty group", () => {
  const allLeaves = (n: Node): Leaf[] =>
    n.type === "leaf" ? [leaf(n)] : kids(n).flatMap(allLeaves);
  const idsOf = (j: SerializedLayout): string[] => allLeaves(j.grid.root).flatMap((l) => l.views);
  const empties = (j: SerializedLayout): Leaf[] =>
    allLeaves(j.grid.root).filter((l) => l.views.length === 0);

  it("removing the last panel of any group leaves no empty group", () => {
    for (const id of idsOf(fixture())) {
      expect(empties(removePanel(fixture(), id))).toEqual([]);
    }
  });

  it("removing the only panel of a single-group layout leaves no empty group", () => {
    const j = fixture();
    j.grid.root = {
      type: "branch",
      size: 900,
      data: [
        { type: "leaf", size: 1400, data: { views: ["preview"], activeView: "preview", id: "1" } },
      ],
    } as unknown as Node;
    j.panels = { preview: j.panels.preview as never };
    const out = removePanel(j, "preview");
    expect(empties(out)).toEqual([]);
    expect(idsOf(out)).toEqual([]);
    expect(out.panels.preview).toBeUndefined();
  });

  it("a root that is itself a leaf is handled", () => {
    const j = fixture();
    j.grid.root = {
      type: "leaf",
      size: 900,
      data: { views: ["preview"], activeView: "preview", id: "1" },
    } as unknown as Node;
    const out = removePanel(j, "preview");
    expect(empties(out)).toEqual([]);
    expect(idsOf(out)).toEqual([]);
    expect(out.panels.preview).toBeUndefined();
  });

  it("removing every panel one by one never leaves an empty group", () => {
    let j = fixture();
    for (const id of idsOf(fixture())) {
      j = removePanel(j, id);
      expect(empties(j)).toEqual([]);
      expect(idsOf(j)).not.toContain(id);
    }
    expect(idsOf(j)).toEqual([]);
  });
});
