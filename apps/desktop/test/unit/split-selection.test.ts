/**
 * What is selected after a split (#683): the half at the playhead, so the Inspector's next edit
 * changes the clip the Preview shows. The store, the history, the split command and the Inspector's
 * panel are the real ones; main is faked by the real `applyBatchToText` on an in-memory
 * project.json, as in history.test.ts, and only the kit's number box is a stand-in, so the test can
 * type into the row the panel draws.
 */
import {
  applyBatchToText,
  createOperationContext,
  type OperationCall,
  seededContext,
} from "@kinetic/project";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProjectBatchMeta, ProjectPayload } from "../../src/shared/bridge.js";
import type { ProjectSelection } from "../../src/shared/selection.js";

type NumberProps = { name?: string; onCommit(n: number, via: "typed"): void };
const drawn = vi.hoisted(() => ({ numbers: new Map<string, unknown>() }));
vi.mock("../../src/ui/look/kit/InlineNumber.js", async (original) => ({
  ...(await original<object>()),
  InlineNumber: (p: NumberProps) => {
    drawn.numbers.set(String(p.name), p);
    return null;
  },
}));

// a static render asks for server snapshots, which the panel has no use for: read the values of now
vi.mock("react", async (original) => ({
  ...(await original<object>()),
  useSyncExternalStore: (_subscribe: unknown, now: () => unknown) => now(),
}));

const clip = (id: string, from: number, duration: number, x: unknown = 0) => ({
  id,
  component: "Rect",
  from,
  duration,
  props: { w: 10, h: 10 },
  transform: { x },
});
const DOC = {
  schemaVersion: 3,
  settings: { width: 100, height: 100, fps: 30, durationFrames: 300, background: "#000000" },
  assets: [],
  tracks: [
    {
      id: "t1",
      name: "One",
      kind: "visual",
      clips: [
        clip("early", 0, 20),
        clip("title", 40, 60, {
          keyframes: [
            { id: "k1", frame: 45, value: 0 },
            { id: "k2", frame: 90, value: 50 },
          ],
        }),
      ],
    },
    { id: "t2", name: "Two", kind: "visual", clips: [clip("photo", 50, 40)] },
  ],
};

let file: string;
let writes: number;
let refuse: boolean;
let hist: typeof import("../../src/ui/history.js");
let store: typeof import("../../src/ui/store.js")["useStore"];
let select: (s: Partial<ProjectSelection>) => void;
let run: (id: string) => Promise<unknown>;
let Inspector: () => unknown;
const offs: (() => void)[] = [];

async function main(batch: OperationCall[], meta: ProjectBatchMeta) {
  if (refuse) return { problem: { key: "project.write.refused" }, reason: "No" };
  const r = applyBatchToText(file, batch, seededContext(createOperationContext(), meta.ids ?? []));
  if ("problem" in r) return { problem: { key: "project.write.refused" }, reason: r.problem };
  if (r.touched.length === 0) return { inverse: r.inverse, touched: [] };
  file = r.text;
  writes++;
  return {
    inverse: r.inverse,
    touched: r.touched,
    write: writes,
    exact: { before: `h${writes - 1}`, after: `h${writes}` },
  };
}

beforeEach(async () => {
  file = `${JSON.stringify(DOC, null, 2)}\n`;
  writes = 0;
  refuse = false;
  vi.stubGlobal("window", {
    kinetic: {
      project: { applyBatch: vi.fn(main) },
      output: { append: vi.fn(async () => {}) },
    },
  });
  vi.resetModules();
  hist = await import("../../src/ui/history.js");
  store = (await import("../../src/ui/store.js")).useStore;
  const { replaceSelection } = await import("../../src/shared/selection.js");
  const { setProjectSelection } = await import("../../src/ui/selection.js");
  select = (s) => setProjectSelection(replaceSelection(s));
  run = (await import("../../src/ui/commands/registry.js")).runCommand;
  const timeline = await import("../../src/ui/panels/timeline/commands.js");
  offs.push(timeline.registerTimelineCommands());
  const { createKineticApi } = await import("../../src/ui/extension-api/host.js");
  const sections = await import("../../src/ui/panels/inspector/builtin-sections.js");
  offs.push(sections.registerBuiltInInspectorSections(createKineticApi("inspector")));
  Inspector = (await import("../../src/ui/panels/inspector/InspectorPanel.js")).InspectorPanel;
  const payload: ProjectPayload = {
    dir: "/p",
    name: "p",
    load: { project: JSON.parse(file), componentCode: "", assets: [] },
    problems: [],
    changed: ["project.json"],
    reason: "open",
    prefs: {},
    writes: 0,
  };
  hist.gatePayload(payload, (p) => store.getState().applyPayload(p));
  store.getState().setFrame(70);
});
afterEach(() => {
  for (const off of offs.splice(0).reverse()) off();
  vi.unstubAllGlobals();
});

type Clip = ReturnType<typeof clip>;
const saved = (): Clip[] =>
  (JSON.parse(file) as { tracks: { clips: Clip[] }[] }).tracks.flatMap((t) => t.clips);
const selected = () => store.getState().selection;
/** The saved clip that starts at `from` and isn't one of the first ones. */
const newAt = (from: number): string => {
  const c = saved().find((x) => x.from === from && !["early", "title", "photo"].includes(x.id));
  if (!c) throw new Error(`no new clip at ${from}`);
  return c.id;
};
/** Types `n` into the Inspector's number row `name`, as the panel draws it for the selection. */
async function type(name: string, n: number) {
  drawn.numbers.clear();
  // a static render reads the store's initial state: show it the state of now
  Object.assign(store.getInitialState(), store.getState());
  renderToStaticMarkup(h(Inspector as () => null));
  const row = drawn.numbers.get(name) as NumberProps | undefined;
  if (!row) throw new Error(`the Inspector shows no ${name}`);
  row.onCommit(n, "typed");
  await hist.changesAnswered();
}

describe("a person's split", () => {
  it("selects the half at the playhead, and the Inspector's next edit changes that half", async () => {
    select({ clips: ["photo"] });
    await run("clip.split");
    const half = newAt(70);
    expect(selected().clips).toEqual([half]);
    await type("X", 33);
    const x = (id: string) => saved().find((c) => c.id === id)?.transform.x;
    expect(x(half)).toBe(33);
    expect(x("photo")).toBe(0);
  });

  it("has the half selected as soon as the split shows, before it is saved", () => {
    select({ clips: ["photo"] });
    const done = run("clip.split");
    expect(selected().clips).toHaveLength(1);
    expect(selected().clips).not.toContain("photo");
    return done;
  });

  it("several clips: each one cut gives its later half, in its place; one the playhead doesn't meet stays selected", async () => {
    select({ clips: ["title", "early", "photo"] });
    await run("clip.split");
    const [a, b, c] = selected().clips;
    expect(b).toBe("early");
    const at70 = saved().filter((x) => x.from === 70);
    expect(at70.map((x) => x.id)).toEqual([a, c]);
    expect(saved()).toHaveLength(5);
  });

  it("with no selected clip under the playhead, nothing is written and the selection stays", async () => {
    select({ clips: ["early"] });
    const before = selected();
    await run("clip.split");
    expect(writes).toBe(0);
    expect(selected()).toBe(before);
  });

  it("leaves the first half's keyframes, and takes the focused value along", async () => {
    select({
      clips: ["title"],
      keyframes: ["k1"],
      focusedValue: { clip: "title", path: ["transform", "x"] },
    });
    await run("clip.split");
    const half = newAt(70);
    expect(selected()).toEqual({
      clips: [half],
      keyframes: [],
      focusedValue: { clip: half, path: ["transform", "x"] },
    });
  });

  it("Undo selects the whole clip again, Redo the later half", async () => {
    select({ clips: ["photo", "early"] });
    await run("clip.split");
    const half = newAt(70);
    await hist.undo();
    expect(saved()).toHaveLength(3);
    expect(selected().clips).toEqual(["photo", "early"]);
    await hist.redo();
    expect(selected().clips).toEqual([half, "early"]);
    await type("Y", 12);
    expect(saved().find((c) => c.id === "photo")?.transform).toEqual({ x: 0 });
    expect(saved().find((c) => c.id === half)?.transform).toMatchObject({ y: 12 });
  });

  it("Undo and Redo leave another selection made since alone", async () => {
    select({ clips: ["photo"] });
    await run("clip.split");
    select({ clips: ["early"] });
    await hist.undo();
    expect(selected().clips).toEqual(["early"]);
    await hist.redo();
    expect(selected().clips).toEqual(["early"]);
  });

  it("splits again and takes both back, one Undo at a time", async () => {
    select({ clips: ["photo"] });
    await run("clip.split");
    const first = newAt(70);
    store.getState().setFrame(80);
    await run("clip.split");
    expect(selected().clips).toEqual([newAt(80)]);
    await hist.undo();
    expect(selected().clips).toEqual([first]);
    await hist.undo();
    expect(selected().clips).toEqual(["photo"]);
  });

  it("Undo keeps a selected key of the later half selected, with its clip", async () => {
    select({ clips: ["title"], keyframes: ["k2"] });
    await run("clip.split");
    expect(selected().keyframes).toEqual(["k2"]);
    await hist.undo();
    expect(selected()).toEqual({ clips: ["title"], keyframes: ["k2"] });
  });

  it.each<[after: string, next: () => Promise<unknown>]>([
    [
      "a split of the later half",
      () => {
        store.getState().setFrame(80);
        return run("clip.split");
      },
    ],
    [
      "a move of the later half",
      () =>
        hist.applyBatch([{ type: "moveClip", payload: { clip: newAt(70), from: 200 } }], {
          by: "you",
        }),
    ],
  ])(
    "one Undo To across a split and %s clears the selection, so no wrong clip is edited",
    async (_after, next) => {
      select({ clips: ["photo"] });
      await run("clip.split");
      await next();
      const first = Math.min(...hist.historyEntries().map((e) => e.id));
      await hist.undoTo(first);
      expect(saved()).toHaveLength(3);
      expect(selected()).toEqual({ clips: [], keyframes: [] });
    },
  );

  it("behind an Undo still being saved, selects the half once the split shows", async () => {
    select({ clips: ["photo"] });
    await type("X", 5);
    const undone = hist.undo();
    await run("clip.split");
    await undone;
    expect(selected().clips).toEqual([newAt(70)]);
  });

  it("refused, keeps the clip selected", async () => {
    select({ clips: ["photo"] });
    refuse = true;
    await run("clip.split");
    expect(saved()).toHaveLength(3);
    expect(selected().clips).toEqual(["photo"]);
  });

  it("deleting the later half doesn't select the first one", async () => {
    select({ clips: ["photo"] });
    await run("clip.split");
    await run("clip.delete");
    expect(selected().clips).toEqual([]);
    select({ clips: ["photo"] });
    await hist.undo();
    expect(selected().clips).toEqual(["photo"]);
  });
});

describe("an agent's split", () => {
  it("leaves a person's selection as it was, through its undo and redo too", async () => {
    select({ clips: ["photo"], keyframes: ["k1"] });
    const before = selected();
    await hist.applyBatch([{ type: "splitClip", payload: { clip: "photo", at: 70 } }], {
      by: "agent:Test",
    });
    expect(saved()).toHaveLength(4);
    expect(selected()).toBe(before);
    await hist.undo("others");
    expect(selected()).toBe(before);
    await hist.redo("others");
    expect(selected()).toBe(before);
  });
});
