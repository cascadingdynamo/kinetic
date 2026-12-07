/**
 * Undo follows a whole-clip move instead of asking (#282, owner 2026-12-06). When the only thing
 * the two tracks share is a whole-clip move (the clip's start and every key moved by the same
 * frames), an undo or redo of the earlier change runs with its frames moved the same way and
 * leaves the clip where it was moved; anything beyond the move still asks. Main is faked by the
 * real `applyBatchToText` on an in-memory project.json, as in history.test.ts; an agent's save
 * from another process (`kinetic apply`) is told the way main tells it (`outsideChangeOf`).
 */

import { isDeepStrictEqual } from "node:util";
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
    // its call puts back a plain value, nothing to move: the same calls, so its own bytes go along
    // (main writes them only while the file is as the save left it; here it isn't)
    expect(metas.at(-1)?.exact).toEqual({ before: "h1", after: "h2" });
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

/**
 * Fix round 1 (review.md): a flip's own write counts as a change for every entry left on either
 * stack (C1), a whole clip is never passed (I1), a followed flip the operations refuse asks (I2),
 * a followed move back takes the place a move to that frame would (I3), and nothing ends without
 * a word (M2).
 */
describe("flips after flips (#282 fix round 1)", () => {
  const clipB = (from: number, track = "t1"): OperationCall => ({
    type: "addClip",
    payload: {
      track,
      clip: { id: "b", component: "Rect", from, duration: 10, props: { w: 1, h: 1 } },
    },
  });
  const clipsOn = (track: number) =>
    (JSON.parse(file) as { tracks: { clips: { id: string; from: number }[] }[] }).tracks[
      track
    ]?.clips.map((c) => [c.id, c.from]);

  it("R1 move over move, both undone: the clip ends where it started", async () => {
    await you(addTitle(), anim(40), key(50, 5));
    await you(move(50));
    await agent(move(55));
    const asked = chooser(false);
    await h.undo("you");
    expect(title()?.from).toBe(45);
    await h.undo("others");
    expect(asked).not.toHaveBeenCalled();
    expect(title()?.from).toBe(40);
    expect(w()).toEqual([
      [40, 1],
      [50, 5],
    ]);
    expect(toasts()).toEqual([]);
  });

  it("R1 redone in turn: each move comes back by its own frames", async () => {
    await you(addTitle(), anim(40), key(50, 5));
    await you(move(50));
    await agent(move(55));
    chooser(false);
    await h.undo("you");
    await h.undo("others");
    await h.redo("you");
    expect(title()?.from).toBe(50);
    await h.redo("others");
    expect(title()?.from).toBe(55);
    expect(w()).toEqual([
      [55, 1],
      [65, 5],
    ]);
    expect(toasts()).toEqual([]);
  });

  it("R2 your trim undone after the agent's move, then the move undone: back where it started", async () => {
    await you(addTitle());
    await you(trimStart(45));
    await agent(move(100));
    const asked = chooser(false);
    await h.undo("you");
    expect([title()?.from, title()?.duration]).toEqual([95, 20]);
    await h.undo("others");
    expect(asked).not.toHaveBeenCalled();
    expect([title()?.from, title()?.duration]).toEqual([40, 20]);
    expect(toasts()).toEqual([]);
  });

  it("R3 undoing a track added with a clip the agent moved since: asks, and Leave It keeps the clip", async () => {
    await you({
      type: "addTrack",
      payload: {
        track: {
          id: "t3",
          name: "Three",
          kind: "visual",
          clips: [
            { id: "title", component: "Rect", from: 40, duration: 20, props: { w: 1, h: 1 } },
          ],
        },
      },
    });
    await agent(move(100));
    const asked = chooser(false);
    await h.undo("you");
    expect(asked).toHaveBeenCalledTimes(1);
    expect(title()?.from).toBe(100);
  });

  it("R4 redoing a track removal after the agent moved its clip: refused with a toast, the clip stays", async () => {
    await you(addTitle());
    await you({ type: "removeTrack", payload: { track: "t1" } });
    await h.undo("you");
    await agent(move(100));
    await h.redo("you");
    expect(toasts().map((t) => t.tone)).toEqual(["bad"]);
    expect(title()?.from).toBe(100);
  });

  it("R5 a followed undo the operation refuses (before frame 0): asks, and Undo Both works", async () => {
    await you(addTitle());
    await you(move(60));
    await agent(move(10));
    const asked = chooser(true);
    await h.undo("you");
    expect(asked).toHaveBeenCalledTimes(1);
    expect(title()?.from).toBe(40);
    expect(toasts()).toEqual([]);
  });

  it("R5 Leave It changes nothing and says nothing more", async () => {
    await you(addTitle());
    await you(move(60));
    await agent(move(10));
    const asked = chooser(false);
    await h.undo("you");
    expect(asked).toHaveBeenCalledTimes(1);
    expect(title()?.from).toBe(10);
    expect(toasts()).toEqual([]);
  });

  it("a followed undo that would land on another clip asks too", async () => {
    await you(addTitle(), clipB(100));
    await you(move(60));
    await agent(move(110));
    const asked = chooser(false);
    await h.undo("you");
    expect(asked).toHaveBeenCalledTimes(1);
    expect(title()?.from).toBe(110);
    expect(toasts()).toEqual([]);
  });

  it("R6 a split undone after the agent moved the first half: asks (the joined clip would move the second half)", async () => {
    await you(addTitle(), anim(40), key(55, 5));
    await you({ type: "splitClip", payload: { clip: "title", at: 50 } });
    await agent(move(30));
    const asked = chooser(false);
    await h.undo("you");
    expect(asked).toHaveBeenCalledTimes(1);
    expect(title()?.from).toBe(30);
    expect(title()?.duration).toBe(10);
  });

  it("R7 two moves that net 0: the agent's old value comes back where it was", async () => {
    await you(addTitle(), anim(40), key(50, 5));
    await agent(key(50, 9, keyAt(50)));
    await you(move(60));
    await you(move(40));
    chooser(false);
    await h.undo("others");
    expect(w()).toEqual([
      [40, 1],
      [50, 5],
    ]);
  });

  it("R8 undoTo across interleaved moves: the agent's old value at the moved frame", async () => {
    await you(addTitle(), anim(40), key(50, 5));
    await agent(key(50, 9, keyAt(50)));
    await you(move(60));
    await agent(setH(4));
    await you(move(70));
    const first = h.historyEntries().find((e) => e.by === "agent:test");
    chooser(false);
    await h.undoTo(first?.id ?? -1);
    expect(title()?.from).toBe(70);
    expect(title()?.props.h).toBe(1);
    expect(w()).toEqual([
      [70, 1],
      [80, 5],
    ]);
  });

  it("R9 the agent's change redone after your move was undone: its keys come back on the clip", async () => {
    await you(addTitle(), anim(40), key(50, 5));
    await agent(key(50, 9, keyAt(50)));
    await you(move(100));
    chooser(false);
    await h.undo("others");
    await h.undo("you");
    expect(title()?.from).toBe(40);
    expect(w()).toEqual([
      [40, 1],
      [50, 5],
    ]);
    await h.redo("others");
    expect(title()?.from).toBe(40);
    expect(w()).toEqual([
      [40, 1],
      [50, 9],
    ]);
    await h.redo("you");
    expect(title()?.from).toBe(100);
    expect(w()).toEqual([
      [100, 1],
      [110, 9],
    ]);
    expect(toasts()).toEqual([]);
  });

  it("R10 a followed move back keeps the clip's place, as a move to that frame on its track does", async () => {
    await you(addTitle(), clipB(100));
    await you(move(60));
    await agent(move(140));
    expect(clipsOn(0)).toEqual([
      ["title", 140],
      ["b", 100],
    ]);
    const asked = chooser(false);
    await h.undo("you");
    expect(asked).not.toHaveBeenCalled();
    expect(clipsOn(0)).toEqual([
      ["title", 120],
      ["b", 100],
    ]);
  });

  it("R11 a trim that cut keys, undone after the agent's move: the clip and its keys come back moved", async () => {
    await you(addTitle(), anim(40), key(55, 5));
    await you(trimStart(50));
    await agent(move(100));
    const asked = chooser(false);
    await h.undo("you");
    expect(asked).not.toHaveBeenCalled();
    expect([title()?.from, title()?.duration]).toEqual([90, 20]);
    expect(w()).toEqual([
      [90, 1],
      [105, 5],
    ]);
    // and the agent's move undone after it: back where it started
    await h.undo("others");
    expect(asked).not.toHaveBeenCalled();
    expect([title()?.from, title()?.duration]).toEqual([40, 20]);
    expect(w()).toEqual([
      [40, 1],
      [55, 5],
    ]);
  });

  it("an undo and a redo of a move under another change cancel: that change's undo is not moved", async () => {
    await you(addTitle(), anim(40), key(50, 5));
    await you(move(45));
    await agent(key(55, 9, keyAt(55)));
    chooser(false);
    await h.undo("you");
    await h.redo("you");
    expect(w()).toEqual([
      [45, 1],
      [55, 9],
    ]);
    await h.undo("others");
    expect(w()).toEqual([
      [45, 1],
      [55, 5],
    ]);
    expect(toasts()).toEqual([]);
  });

  it("undoTo of two changes to one value, then two redos: the newest value comes back last", async () => {
    await you(addTitle());
    await you(setH(2));
    await you(setH(3));
    const first = h.historyEntries().find((e) => e.calls[0]?.type === "setProp");
    await h.undoTo(first?.id ?? -1);
    expect(title()?.props.h).toBe(1);
    await h.redo("you");
    await h.redo("you");
    expect(title()?.props.h).toBe(3);
    expect(toasts()).toEqual([]);
  });
});

describe("a project opened after another (#282 fix round 1)", () => {
  it("its changes are ordered by its own writes: a conflict still asks", async () => {
    await you(addTitle(), anim(40), key(50, 5));
    await you(setH(2));
    await you(setH(3));
    // another project: main numbers its writes from 0 again
    h.clearHistory();
    file = `${JSON.stringify(DOC, null, 2)}\n`;
    writes = 0;
    h.gatePayload(payload({ reason: "open", writes: 0 }), (p) =>
      store.useStore.getState().applyPayload(p),
    );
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
});

describe("refusals that no question can take back (#282 fix round 1)", () => {
  it("an older change undone under an outside save: asks, since the save's undo would put it back", async () => {
    await you(addTitle());
    await you(setH(5));
    const before = Buffer.from(file);
    const doc = JSON.parse(file);
    doc.tracks[0].clips[0].props.w = 7;
    file = `${JSON.stringify(doc, null, 2)}\n`;
    const c = outsideChangeOf(before, Buffer.from(file));
    writes++;
    h.recordOutside({
      write: writes,
      inverse: c?.inverse ?? [],
      touched: c?.touched ?? [],
      exact: { before: `h${writes - 1}`, after: `h${writes}` },
    });
    const asked = chooser(false);
    await h.undo("you");
    expect(asked).toHaveBeenCalledTimes(1);
    expect([title()?.props.w, title()?.props.h]).toEqual([7, 5]);
    chooser(true);
    await h.undo("you");
    expect([title()?.props.w, title()?.props.h]).toEqual([1, 1]);
    expect(toasts()).toEqual([]);
  });

  it("two changes to one value undone together: redoing the later one first is refused, in order both come back", async () => {
    await you(addTitle());
    await you(setH(2));
    await agent(setH(3));
    chooser(true);
    await h.undo("you");
    expect(title()?.props.h).toBe(1);
    await h.redo("others");
    expect(title()?.props.h).toBe(1);
    expect(toasts().map((t) => t.tone)).toEqual(["bad"]);
    await h.redo("you");
    expect(title()?.props.h).toBe(2);
    await h.redo("others");
    expect(title()?.props.h).toBe(3);
  });
});

/**
 * The class invariant, as a property (#282 fix round 1): random short sequences of moves, trims,
 * key edits, undos, redos and undoTo on both tracks, the questions answered at random. Every
 * flip either changes the file, asks, or says why not (no silent failure); every file is valid;
 * and undoing everything (Undo Both to every question) gives back the file the sequence started
 * from, then redoing everything and undoing it again does too: no step left a clip's start or a
 * key anywhere a change can't account for. Seeded, so a failure names its sequence.
 */
describe("any sequence undoes back to where it started (#282 fix round 1)", () => {
  const START = {
    ...DOC,
    tracks: [
      {
        id: "t1",
        name: "One",
        kind: "visual",
        clips: [
          {
            id: "title",
            component: "Rect",
            from: 40,
            duration: 20,
            props: {
              w: {
                keyframes: [
                  { id: "ka", frame: 40, value: 1 },
                  { id: "kb", frame: 50, value: 5 },
                ],
              },
              h: 1,
            },
          },
          { id: "b", component: "Rect", from: 150, duration: 10, props: { w: 1, h: 1 } },
        ],
      },
      { id: "t2", name: "Two", kind: "visual", clips: [] },
    ],
  };

  const SEEDS = Number(process.env.R282_SEEDS ?? 150);
  const STEPS = Number(process.env.R282_STEPS ?? 16);

  /** mulberry32: a small seeded generator. */
  function rng(seed: number) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  async function sequence(seed: number): Promise<void> {
    const r = rng(seed);
    const int = (lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));
    const pick = <T>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)] as T;
    h.clearHistory();
    file = `${JSON.stringify(START, null, 2)}\n`;
    writes = 0;
    h.gatePayload(payload({ reason: "open", writes: 0 }), (p) =>
      store.useStore.getState().applyPayload(p),
    );
    const start = file;
    h.setConflictChooser(async () => r() < 0.5);
    store.useStore.setState({ toasts: [] });
    const log: string[] = [];
    const fail = (why: string): never => {
      const said = toasts().map((t) => `  ${t.text}`);
      const rows = h
        .historyEntries()
        .map(
          (e) =>
            `  #${e.id} ${e.by} ${e.undoneSeq === undefined ? "done" : "undone"} ${JSON.stringify(e.calls)}`,
        );
      throw new Error(
        `seed ${seed}: ${why}\n${log.join("\n")}\ntoasts:\n${said.join("\n")}\nentries:\n${rows.join("\n")}`,
      );
    };
    /** The file and which entries are done: what a flip changes (an undo and a redo of the same
        frames can leave the file as it was). */
    const state = () =>
      `${file}${h
        .historyEntries()
        .map((e) => e.undoneSeq ?? "-")
        .join()}`;
    const keys = () => {
      const v = title()?.props.w;
      return typeof v === "object" ? v.keyframes : [];
    };

    /** A flip of `track` must change the file, ask, or toast, when it was possible. */
    async function flip(kind: "undo" | "redo" | "undoTo", track: "you" | "others", yes = false) {
      const can = kind === "redo" ? h.canRedo(track) : h.canUndo(track);
      const was = state();
      const toastsWere = toasts();
      let asked = 0;
      h.setConflictChooser(async () => {
        asked++;
        return yes || r() < 0.5;
      });
      if (kind === "undoTo") {
        const done = h.historyEntries().filter((e) => e.undoneSeq === undefined);
        if (done.length === 0) return;
        const e = pick(done);
        log.push(`undoTo ${e.by} #${e.id}`);
        await h.undoTo(e.id);
      } else {
        log.push(`${kind} ${track}`);
        await (kind === "undo" ? h.undo(track) : h.redo(track));
      }
      if (kind !== "undoTo" && !can) return;
      if (state() === was && asked === 0 && toasts() === toastsWere)
        fail(`${kind} ${track} did nothing and said nothing`);
    }

    for (let i = 0; i < STEPS; i++) {
      const by = r() < 0.5 ? "you" : "agent:test";
      const step = int(0, 9);
      const t = title();
      if (step <= 5 && t) {
        let call: OperationCall;
        if (step === 0)
          call = r() < 0.2 ? move(int(0, 120), pick(["t1", "t2"])) : move(int(0, 120));
        else if (step === 1) call = trimStart(t.from + int(-5, 8));
        else if (step === 2)
          call = {
            type: "trimClip",
            payload: { clip: "title", edge: "end", frame: t.from + t.duration + int(-8, 8) },
          };
        else if (step === 3 && keys().length > 0)
          call = key(pick(keys()).frame, int(0, 9), pick(keys()).id);
        else if (step === 4) call = key(t.from + int(0, t.duration - 1), int(0, 9));
        else call = setH(int(2, 9));
        log.push(`${by} ${JSON.stringify(call)}`);
        await h.applyBatch([call], { by });
      } else if (step <= 7)
        await flip(r() < 0.5 ? "undo" : "redo", by === "you" ? "you" : "others");
      else if (step === 8) await flip("undoTo", by === "you" ? "you" : "others");
      else await flip("redo", by === "you" ? "you" : "others");
    }

    /** Undo everything, Undo Both to every question: true once nothing is left to undo, false
        when every undo left is refused (each said so; checked by `flip`). */
    async function undoAll(what: string): Promise<boolean> {
      for (let n = 0; n < 200; n++) {
        if (!h.canUndo("you") && !h.canUndo("others")) return true;
        const was = state();
        for (const track of ["you", "others"] as const) {
          if (!h.canUndo(track)) continue;
          await flip("undo", track, true);
          if (state() !== was) break;
        }
        if (state() === was) return false;
      }
      return fail(`${what}: undo never ended`);
    }

    /** Redo everything the history still holds; a refused redo (it says so) tries the other
        track, and both refused ends it. */
    async function redoAll(): Promise<void> {
      for (let n = 0; n < 200; n++) {
        const was = state();
        for (const track of ["you", "others"] as const) {
          if (!h.canRedo(track)) continue;
          await flip("redo", track, true);
          if (state() !== was) break;
        }
        if (state() === was) return;
      }
    }

    // undo everything; an undo refused because a change under it is undone (an overlap the
    // follow would make, say) is what a user meets too: redo, then undo again
    let done = await undoAll("undo all");
    for (let round = 0; !done && round < 3; round++) {
      await redoAll();
      done = await undoAll(`undo all, round ${round + 2}`);
    }
    if (!done) {
      blocked.push(seed);
      return;
    }
    if (!isDeepStrictEqual(JSON.parse(file), JSON.parse(start)))
      fail(`everything undone, but the file is not where it started:\n${file}`);
    // and back: redo everything the history still holds, then undo it all again
    await redoAll();
    done = await undoAll("undo all again");
    for (let round = 0; !done && round < 3; round++) {
      await redoAll();
      done = await undoAll(`undo all again, round ${round + 2}`);
    }
    if (!done) blocked.push(seed);
    else if (!isDeepStrictEqual(JSON.parse(file), JSON.parse(start)))
      fail(`everything undone again, but the file is not where it started:\n${file}`);
  }

  /** Seeds whose undo was refused to the end (each refusal said so): a follow that can't be
      made without an overlap waits for a redo. */
  const blocked: number[] = [];

  it("seeded sequences", async () => {
    for (let seed = Number(process.env.R282_FROM ?? 1); seed <= SEEDS; seed++) await sequence(seed);
    if (process.env.R282_SEEDS) console.log(`blocked to the end: ${blocked.join(", ") || "none"}`);
    expect(blocked).toEqual([]);
  }, 120_000);
});
