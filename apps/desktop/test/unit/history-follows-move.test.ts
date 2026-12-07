/**
 * Undo follows a whole-clip move instead of asking (#282, owner 2026-12-06). When the only thing
 * the two tracks share is a whole-clip move (the clip's start and every key moved by the same
 * frames), an undo or redo of the earlier change runs with its frames moved the same way and
 * leaves the clip where it was moved; anything beyond the move still asks. Main is faked by the
 * real `applyBatchToText` on an in-memory project.json, as in history.test.ts; an agent's save
 * from another process (`kinetic apply`) is told the way main tells it (`outsideChangeOf`).
 */
import {
  applyBatchToText,
  createOperationContext,
  type OperationCall,
  seededContext,
} from "@kinetic/project";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { outsideChangeOf } from "../../src/main/project-write.js";
import type { ProjectBatchMeta, ProjectPayload } from "../../src/shared/bridge.js";

type History = typeof import("../../src/ui/history.js");
type Store = typeof import("../../src/ui/store.js");

let file: string;
let metas: ProjectBatchMeta[];
let writes: number;
let h: History;
let store: Store;

async function main(batch: OperationCall[], meta: ProjectBatchMeta) {
  metas.push(meta);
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

const DOC = {
  schemaVersion: 2,
  settings: { width: 100, height: 100, fps: 30, durationFrames: 300, background: "#000000" },
  assets: [],
  tracks: [
    { id: "t1", name: "One", kind: "visual", clips: [] },
    { id: "t2", name: "Two", kind: "visual", clips: [] },
  ],
};

const payload = (over: Partial<ProjectPayload> = {}): ProjectPayload => ({
  dir: "/p",
  name: "p",
  load: { project: JSON.parse(file), componentCode: "", assets: [] },
  problems: [],
  changed: ["project.json"],
  reason: "reload",
  prefs: {},
  writes,
  ...over,
});

beforeEach(async () => {
  file = `${JSON.stringify(DOC, null, 2)}\n`;
  metas = [];
  writes = 0;
  vi.stubGlobal("window", {
    kinetic: {
      project: { applyBatch: vi.fn(main) },
      output: { append: vi.fn(async () => {}) },
    },
  });
  vi.resetModules();
  h = await import("../../src/ui/history.js");
  store = await import("../../src/ui/store.js");
  h.gatePayload(payload({ reason: "open", writes: 0 }), (p) =>
    store.useStore.getState().applyPayload(p),
  );
});
afterEach(() => vi.unstubAllGlobals());

// ---- the title clip and its calls ----

type Key = { id: string; frame: number; value: unknown; easing?: unknown };
type Title = {
  from: number;
  duration: number;
  props: { w: number | { keyframes: Key[] }; h: number };
};
const title = (): Title | undefined => {
  const d = JSON.parse(file) as { tracks: { clips: (Title & { id: string })[] }[] };
  return d.tracks.flatMap((t) => t.clips).find((c) => c.id === "title");
};
const trackOfTitle = (): string | undefined => {
  const d = JSON.parse(file) as { tracks: { id: string; clips: { id: string }[] }[] };
  return d.tracks.find((t) => t.clips.some((c) => c.id === "title"))?.id;
};
/** The title's w keys as [frame, value] pairs, or its plain value. */
const w = () => {
  const v = title()?.props.w;
  return typeof v === "object" ? v.keyframes.map((k) => [k.frame, k.value]) : v;
};
const keyAt = (frame: number): string => {
  const v = title()?.props.w;
  const k = typeof v === "object" ? v.keyframes.find((x) => x.frame === frame) : undefined;
  if (!k) throw new Error(`no key at ${frame}`);
  return k.id;
};

const addTitle = (): OperationCall => ({
  type: "addClip",
  payload: {
    track: "t1",
    clip: { id: "title", component: "Rect", from: 40, duration: 20, props: { w: 1, h: 1 } },
  },
});
const anim = (frame: number): OperationCall => ({
  type: "setAnimated",
  payload: { clip: "title", path: ["props", "w"], animated: true, frame },
});
const key = (frame: number, value: number, id?: string): OperationCall => ({
  type: "setKeyframe",
  payload: { clip: "title", path: ["props", "w"], frame, value, ...(id ? { key: id } : {}) },
});
const move = (from: number, track?: string): OperationCall => ({
  type: "moveClip",
  payload: { clip: "title", from, ...(track ? { track } : {}) },
});
const trimStart = (frame: number): OperationCall => ({
  type: "trimClip",
  payload: { clip: "title", edge: "start", frame },
});
const setH = (value: number): OperationCall => ({
  type: "setProp",
  payload: { clip: "title", path: ["props", "h"], value },
});

const you = (...calls: OperationCall[]) => h.applyBatch(calls, { by: "you" });
const agent = (...calls: OperationCall[]) => h.applyBatch(calls, { by: "agent:test" });

/** Counts the questions Undo asks, answering `answer`. */
function chooser(answer: boolean) {
  const asked = vi.fn(async (_c: unknown) => answer);
  h.setConflictChooser(asked as never);
  return asked;
}
const toasts = () => store.useStore.getState().toasts;

describe("the owner's cases (#282)", () => {
  it("A: you add, the agent animates, you move: undoing the agent's change takes the animation away and leaves the clip moved, without asking", async () => {
    await you(addTitle());
    await agent(anim(40), key(50, 9));
    await you(move(100));
    expect(w()).toEqual([
      [100, 1],
      [110, 9],
    ]);
    const asked = chooser(false);
    await h.undo("others");
    expect(asked).not.toHaveBeenCalled();
    expect(title()?.from).toBe(100);
    expect(w()).toBe(1);
    expect(h.canUndo("others")).toBe(false);
    expect(h.canUndo("you")).toBe(true);
    expect(toasts()).toEqual([]);
  });

  it("A, an existing key: the agent's old value comes back at the moved frame, not the frame before the move", async () => {
    await you(addTitle(), anim(40), key(50, 5));
    await agent(key(50, 9, keyAt(50)));
    await you(move(100));
    const asked = chooser(false);
    await h.undo("others");
    expect(asked).not.toHaveBeenCalled();
    expect(title()?.from).toBe(100);
    expect(w()).toEqual([
      [100, 1],
      [110, 5],
    ]);
  });

  it("B: you change another value instead of moving: no question", async () => {
    await you(addTitle());
    await agent(anim(40), key(50, 9));
    await you(setH(7));
    const asked = chooser(false);
    await h.undo("others");
    expect(asked).not.toHaveBeenCalled();
    expect(w()).toBe(1);
    expect(title()?.props.h).toBe(7);
  });

  it("C: undoing your move after the agent animated: the clip and its keys go back together, no question", async () => {
    await you(addTitle());
    await agent(anim(40), key(50, 9));
    await you(move(100));
    const asked = chooser(false);
    await h.undo("you");
    expect(asked).not.toHaveBeenCalled();
    expect(title()?.from).toBe(40);
    expect(w()).toEqual([
      [40, 1],
      [50, 9],
    ]);
  });

  it("D: you move, then the agent animates; undoing your move takes the agent's keys back with the clip, no question", async () => {
    await you(addTitle());
    await you(move(100));
    await agent(anim(100), key(110, 9));
    const asked = chooser(false);
    await h.undo("you");
    expect(asked).not.toHaveBeenCalled();
    expect(title()?.from).toBe(40);
    expect(w()).toEqual([
      [40, 1],
      [50, 9],
    ]);
  });
});

describe("what still asks (#282)", () => {
  it("you change the value of a key the agent set: Undo asks, and Leave It changes nothing", async () => {
    await you(addTitle());
    await agent(anim(40), key(50, 9));
    await you(key(50, 3, keyAt(50)));
    const asked = chooser(false);
    await h.undo("others");
    expect(asked).toHaveBeenCalledTimes(1);
    expect(w()).toEqual([
      [40, 1],
      [50, 3],
    ]);
  });

  it("you move one key on its own: Undo asks", async () => {
    await you(addTitle());
    await agent(anim(40), key(50, 9));
    await you(key(55, 9, keyAt(50)));
    const asked = chooser(false);
    await h.undo("others");
    expect(asked).toHaveBeenCalledTimes(1);
  });

  it("you move the clip and one key in the same change (not a whole-clip move): Undo asks", async () => {
    await you(addTitle());
    await agent(anim(40), key(50, 9));
    const k = keyAt(50);
    await you(move(100), key(115, 9, k));
    const asked = chooser(false);
    await h.undo("others");
    expect(asked).toHaveBeenCalledTimes(1);
    expect(title()?.from).toBe(100);
  });

  it("the agent added the clip you moved: undoing the add takes the clip out, so it asks", async () => {
    await agent(addTitle());
    await you(move(100));
    const asked = chooser(false);
    await h.undo("others");
    expect(asked).toHaveBeenCalledTimes(1);
    expect(title()?.from).toBe(100);
  });

  it("your move in time, then the agent moved the clip to another track: undoing yours asks (its undo names the track)", async () => {
    await you(addTitle());
    await you(move(60));
    await agent(move(100, "t2"));
    const asked = chooser(false);
    await h.undo("you");
    expect(asked).toHaveBeenCalledTimes(1);
    expect(trackOfTitle()).toBe("t2");
    expect(title()?.from).toBe(100);
  });

  it("Undo Both on a real disagreement still takes both back", async () => {
    await you(addTitle());
    await agent(anim(40), key(50, 9));
    await you(key(50, 3, keyAt(50)));
    chooser(true);
    await h.undo("others");
    expect(w()).toBe(1);
  });
});

describe("rebasing over several changes (#282)", () => {
  it("over two moves: the old value comes back moved by both", async () => {
    await you(addTitle(), anim(40), key(50, 5));
    await agent(key(50, 9, keyAt(50)));
    await you(move(100));
    await you(move(130));
    const asked = chooser(false);
    await h.undo("others");
    expect(asked).not.toHaveBeenCalled();
    expect(title()?.from).toBe(130);
    expect(w()).toEqual([
      [130, 1],
      [140, 5],
    ]);
  });

  it("over a move and a trim: only the move moves the keys (a trim never does)", async () => {
    await you(addTitle(), anim(40), key(50, 5));
    await agent(key(50, 9, keyAt(50)));
    await you(move(100));
    await you(trimStart(105));
    const asked = chooser(false);
    await h.undo("others");
    expect(asked).not.toHaveBeenCalled();
    expect(title()?.from).toBe(105);
    expect(title()?.duration).toBe(15);
    expect(w()).toEqual([
      [100, 1],
      [110, 5],
    ]);
  });

  it("your trim, then the agent moves the clip: undoing your trim puts the start back where the move took it", async () => {
    await you(addTitle());
    await you(trimStart(45));
    await agent(move(100));
    const asked = chooser(false);
    await h.undo("you");
    expect(asked).not.toHaveBeenCalled();
    expect(title()?.from).toBe(95);
    expect(title()?.duration).toBe(20);
  });

  it("redo after a move on the other track: the agent's keys come back at the moved frames", async () => {
    await you(addTitle());
    await agent(anim(40), key(50, 9));
    await h.undo("others");
    expect(w()).toBe(1);
    await you(move(100));
    await h.redo("others");
    expect(toasts()).toEqual([]);
    expect(title()?.from).toBe(100);
    expect(w()).toEqual([
      [100, 1],
      [110, 9],
    ]);
    // and its undo again follows nothing new: back to the plain value, the clip stays
    chooser(false);
    await h.undo("others");
    expect(w()).toBe(1);
    expect(title()?.from).toBe(100);
  });

  it("the agent's change undone after your move, then redone: back as it was, at the moved frames", async () => {
    await you(addTitle());
    await agent(anim(40), key(50, 9));
    await you(move(100));
    await h.undo("others");
    expect(w()).toBe(1);
    await h.redo("others");
    expect(toasts()).toEqual([]);
    expect(w()).toEqual([
      [100, 1],
      [110, 9],
    ]);
  });

  it("a redo the other track's later change refuses stays refused (a value changed, not a move)", async () => {
    await you(addTitle());
    await agent(anim(40), key(50, 9));
    await h.undo("others");
    await you(setH(3), {
      type: "setProp",
      payload: { clip: "title", path: ["props", "w"], value: 4 },
    });
    await h.redo("others");
    expect(toasts().at(-1)?.tone).toBe("bad");
    expect(w()).toBe(4);
    expect(h.canRedo("others")).toBe(true);
  });

  it("merged nudges are one move: the undo follows their sum", async () => {
    await you(addTitle(), anim(40), key(50, 5));
    await agent(key(50, 9, keyAt(50)));
    await h.applyBatch([move(41)], { by: "you", merge: "nudge" });
    await h.applyBatch([move(42)], { by: "you", merge: "nudge" });
    expect(h.historyEntries().filter((e) => e.by === "you")).toHaveLength(2);
    const asked = chooser(false);
    await h.undo("others");
    expect(asked).not.toHaveBeenCalled();
    expect(w()).toEqual([
      [42, 1],
      [52, 5],
    ]);
  });
});

describe("byte-exact undo (#282)", () => {
  it("an entry's undo is byte for byte only while the file is as it left it: a rebased one is not", async () => {
    await you(addTitle());
    await agent(anim(40), key(50, 9));
    await you(move(100));
    await h.undo("others");
    expect(metas.at(-1)).toMatchObject({ step: "undo" });
    expect(metas.at(-1)?.exact).toBeUndefined();
    // the move's own undo, nothing after it to follow: its own bytes, which main writes only if
    // the file still has them (it doesn't: the agent's undo came after)
    await h.undo("you");
    expect(metas.at(-1)).toMatchObject({ step: "undo", exact: { before: "h2", after: "h3" } });
  });

  it("a redo moved to follow a later move is not byte for byte either", async () => {
    await you(addTitle());
    await agent(anim(40), key(50, 9));
    await h.undo("others");
    await you(move(100));
    await h.redo("others");
    expect(metas.at(-1)).toMatchObject({ step: "redo" });
    expect(metas.at(-1)?.exact).toBeUndefined();
  });
});

describe("an agent's save from another process (kinetic apply, #282)", () => {
  /** The agent saves `edit` of the file from another process; main tells it as `outsideChangeOf`
      does for a save its note proves (`byAgent`), and the page records it. */
  function agentSave(edit: (doc: { tracks: { clips: Record<string, unknown>[] }[] }) => void) {
    const before = Buffer.from(file);
    const doc = JSON.parse(file);
    edit(doc);
    file = `${JSON.stringify(doc, null, 2)}\n`;
    const c = outsideChangeOf(before, Buffer.from(file), true);
    if (!c) throw new Error("no change");
    writes++;
    h.recordOutside({
      write: writes,
      inverse: c.inverse,
      touched: c.touched,
      exact: { before: `h${writes - 1}`, after: `h${writes}` },
      by: "agent:Claude",
    });
  }
  const animate = (doc: { tracks: { clips: Record<string, unknown>[] }[] }) => {
    const c = doc.tracks[0]?.clips[0] as { props: Record<string, unknown> };
    c.props.w = {
      keyframes: [
        { id: "ka", frame: 40, value: 1 },
        { id: "kb", frame: 50, value: 9 },
      ],
    };
  };

  it("its undo is value by value, and while the file is as it left it, byte for byte", async () => {
    await you(addTitle());
    agentSave(animate);
    const [entry] = h.historyEntries().filter((e) => e.by === "agent:Claude");
    expect(entry?.inverse.map((c) => c.type)).toEqual(["restoreValues"]);
    await h.undo("others");
    expect(metas.at(-1)).toMatchObject({ step: "undo", exact: { before: "h1", after: "h2" } });
    expect(w()).toBe(1);
  });

  it("A through kinetic apply: undoing the agent's save follows your later move, without asking", async () => {
    await you(addTitle());
    agentSave(animate);
    await you(move(100));
    const asked = chooser(false);
    await h.undo("others");
    expect(asked).not.toHaveBeenCalled();
    expect(title()?.from).toBe(100);
    expect(w()).toBe(1);
    expect(metas.at(-1)?.exact).toBeUndefined();
  });

  it("an existing key the agent changed: its old value comes back at the moved frame", async () => {
    await you(addTitle(), anim(40), key(50, 5));
    agentSave((doc) => {
      const c = doc.tracks[0]?.clips[0] as { props: { w: { keyframes: Key[] } } };
      (c.props.w.keyframes[1] as Key).value = 9;
    });
    await you(move(100));
    const asked = chooser(false);
    await h.undo("others");
    expect(asked).not.toHaveBeenCalled();
    expect(w()).toEqual([
      [100, 1],
      [110, 5],
    ]);
  });

  it("B through kinetic apply: your change to another value: no question", async () => {
    await you(addTitle());
    agentSave(animate);
    await you(setH(7));
    const asked = chooser(false);
    await h.undo("others");
    expect(asked).not.toHaveBeenCalled();
    expect(w()).toBe(1);
    expect(title()?.props.h).toBe(7);
  });

  it("you change a key the agent's save set: still asks", async () => {
    await you(addTitle());
    agentSave(animate);
    await you(key(50, 3, "kb"));
    const asked = chooser(false);
    await h.undo("others");
    expect(asked).toHaveBeenCalledTimes(1);
  });

  it("a save by another program (no agent note) keeps its whole-document undo, and asks over your move", async () => {
    await you(addTitle());
    const before = Buffer.from(file);
    const doc = JSON.parse(file);
    animate(doc);
    file = `${JSON.stringify(doc, null, 2)}\n`;
    const c = outsideChangeOf(before, Buffer.from(file));
    expect(c?.inverse.map((x) => x.type)).toEqual(["replaceDocument"]);
    writes++;
    h.recordOutside({
      write: writes,
      inverse: c?.inverse ?? [],
      touched: c?.touched ?? [],
      exact: { before: "h1", after: "h2" },
    });
    await you(move(100));
    const asked = chooser(false);
    await h.undo("others");
    expect(asked).toHaveBeenCalledTimes(1);
  });
});
