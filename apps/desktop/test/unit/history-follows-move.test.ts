/**
 * Undo follows a whole-clip move instead of asking (#282, owner 2026-12-06). When the only thing
 * the two tracks share is a whole-clip move (the clip's start and every key moved by the same
 * frames), an undo or redo of the earlier change runs with its frames moved the same way and
 * leaves the clip where it was moved; anything beyond the move still asks. Main is faked by the
 * real `applyBatchToText` on an in-memory project.json, as in history.test.ts; an agent's save
 * from another process (`kinetic apply`) is told the way main tells it (`outsideChangeOf`).
 */

import { Session } from "node:inspector";
import { isDeepStrictEqual } from "node:util";
import {
  applyBatchToText,
  CURRENT_SCHEMA_VERSION,
  createOperationContext,
  type OperationCall,
  seededContext,
} from "@kinetic/project";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { outsideChangeOf } from "../../src/main/project-write.js";
import type { ProjectBatchMeta, ProjectPayload } from "../../src/shared/bridge.js";
import {
  CALIBRATION_DECK_MS,
  RELATIVE_COST_HANG_MS,
  relativeCost,
} from "./helpers/relative-time.js";

type History = typeof import("../../src/ui/history.js");
type Conflict = import("../../src/ui/history.js").Conflict;
type PlanPass = import("../../src/ui/history.js").PlanPass;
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

/**
 * Counts the calls of the app's own functions and callbacks, as V8 counts them for coverage: the
 * same work gives the same count on a busy machine. Loops that call nothing and copies the
 * engine makes itself aren't seen.
 */
function callCounter() {
  const session = new Session();
  session.connect();
  session.post("Profiler.enable");
  // `detailed` (counts per block) misses functions compiled before this
  session.post("Profiler.startPreciseCoverage", { callCount: true, detailed: false });
  return {
    /** The calls since the last take. */
    take(): number {
      let calls = 0;
      // answered before `post` returns: the session is on this thread
      session.post("Profiler.takePreciseCoverage", (err, { result }) => {
        if (err) throw err;
        for (const script of result) {
          if (!/[\\/]src[\\/]/.test(script.url) || script.url.includes("node_modules")) continue;
          for (const f of script.functions) calls += f.ranges[0]?.count ?? 0;
        }
      });
      return calls;
    },
    stop: () => session.disconnect(),
  };
}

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

/** The Timeline's multi-move (#290) of the title and a second clip, by frames and tracks. */
const moveBoth = (by: number, tracks = 0): OperationCall => ({
  type: "moveClips",
  payload: { clips: ["title", "b"], by, ...(tracks ? { tracks } : {}) },
});
const addB = (): OperationCall => ({
  type: "addClip",
  payload: {
    track: "t1",
    clip: { id: "b", component: "Rect", from: 150, duration: 10, props: { w: 1, h: 1 } },
  },
});
const fromOf = (id: string): number | undefined => {
  const d = JSON.parse(file) as { tracks: { clips: { id: string; from: number }[] }[] };
  return d.tracks.flatMap((t) => t.clips).find((c) => c.id === id)?.from;
};

describe("the Timeline's multi-move follows as a move does (#282 with #290)", () => {
  it("A with a multi-move: undoing the agent's animation leaves both clips moved, without asking", async () => {
    await you(addTitle(), addB());
    await agent(anim(40), key(50, 9));
    await you(moveBoth(60, 1));
    const asked = chooser(false);
    await h.undo("others");
    expect(asked).not.toHaveBeenCalled();
    expect(w()).toBe(1);
    expect(title()?.from).toBe(100);
    expect(trackOfTitle()).toBe("t2");
    expect(fromOf("b")).toBe(210);
  });

  it("C with a multi-move: undoing yours takes the clips and the agent's keys back together, no question", async () => {
    await you(addTitle(), addB());
    await agent(anim(40), key(50, 9));
    await you(moveBoth(60, 1));
    const asked = chooser(false);
    await h.undo("you");
    expect(asked).not.toHaveBeenCalled();
    expect(trackOfTitle()).toBe("t1");
    expect(fromOf("b")).toBe(150);
    expect(w()).toEqual([
      [40, 1],
      [50, 9],
    ]);
  });

  it("your multi-move, then the agent moved the title: undoing yours follows, the title keeps the agent's frames", async () => {
    await you(addTitle(), addB());
    await you(moveBoth(20));
    await agent(move(100));
    const asked = chooser(false);
    await h.undo("you");
    expect(asked).not.toHaveBeenCalled();
    expect(title()?.from).toBe(80);
    expect(fromOf("b")).toBe(150);
  });

  it("your multi-move in time, then the agent moved the title to another track: undoing yours asks (its places are on the old track)", async () => {
    await you(addTitle(), addB());
    await you(moveBoth(20));
    await agent(move(100, "t2"));
    const asked = chooser(false);
    await h.undo("you");
    expect(asked).toHaveBeenCalledTimes(1);
    expect(trackOfTitle()).toBe("t2");
    expect(title()?.from).toBe(100);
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
  function agentSave(
    edit: (doc: { tracks: { clips: Record<string, unknown>[] }[] }) => void,
    request?: string,
  ) {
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
      ...(request ? { request } : {}),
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

  it("a whole request's undo (#289) follows your move made between its steps, in one write", async () => {
    await you(addTitle());
    agentSave(animate, "r1");
    await you(move(100));
    agentSave((doc) => {
      const c = doc.tracks[0]?.clips[0] as { props: Record<string, unknown> };
      c.props.h = 4;
    }, "r1");
    const asked = chooser(false);
    const undos = metas.length;
    await h.undo("others");
    expect(asked).not.toHaveBeenCalled();
    expect(metas.length - undos).toBe(1);
    expect(title()?.from).toBe(100);
    expect(w()).toBe(1);
    expect(title()?.props.h).toBe(1);
  });

  it("a hand-written asset path the agent replaced comes back beside your later change (#206)", async () => {
    const pic = { id: "pic", type: "image", path: "./pics/logo.png" };
    file = `${JSON.stringify({ ...DOC, assets: [pic] }, null, 2)}\n`;
    h.gatePayload(payload({ reason: "open", writes: 0 }), (p) =>
      store.useStore.getState().applyPayload(p),
    );
    agentSave((doc) => {
      Object.assign(doc, { assets: [{ ...pic, path: "new.png" }] });
    });
    await you(addTitle());
    const asked = chooser(false);
    await h.undo("others");
    expect(asked).not.toHaveBeenCalled();
    expect(JSON.parse(file).assets).toEqual([pic]);
    expect(title()?.from).toBe(40);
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
    // whose the undone change is tells it from the refused one of the same name (m2)
    expect(toasts()[0]?.text).toBe(
      "Couldn't redo “Change Height” while your “Change Height” is undone",
    );
    await h.redo("you");
    expect(title()?.props.h).toBe(2);
    await h.redo("others");
    expect(title()?.props.h).toBe(3);
  });
});

/**
 * Re-review 1, N2: following can leave a knot, an undo whose followed calls are refused while the
 * change they follow is undone (its redo refused in turn). CLAUDE.md rule 3: every change stays
 * undoable, so that undo rewinds instead: every write since the change is taken back, each by the
 * calls its entry held right after it, asked first with its own question (fix round 3).
 */
describe("an undo following can't make rewinds instead (#282 fix round 2)", () => {
  const clipB: OperationCall = {
    type: "addClip",
    payload: {
      track: "t1",
      clip: { id: "b", component: "Rect", from: 150, duration: 10, props: { w: 1, h: 1 } },
    },
  };
  const moveB = (from: number): OperationCall => ({
    type: "moveClip",
    payload: { clip: "b", from },
  });
  /** The agent's move, followed, would put the title over clip b: following your trim's undo
      made under it, and your later move of b to where it would land. */
  async function knot() {
    await you(addTitle(), clipB);
    await you(trimStart(45)); // 45, 15 long
    await agent(move(100)); // 100 to 115
    await h.undo("you"); // the trim, followed under the move: 95, 20 long
    await you(moveB(45)); // b 45 to 55, where the move's undo would put the title
    expect([title()?.from, title()?.duration]).toEqual([95, 20]);
  }

  it("asks to rewind, naming what it undoes and what comes back as done; Cancel changes nothing", async () => {
    await knot();
    const was = file;
    const asked = chooser(false);
    await h.undo("others");
    expect(asked).toHaveBeenCalledTimes(1);
    const c = asked.mock.calls[0]?.[0] as Conflict;
    // re-review 2, I1: a rewind has its own question; your undone trim comes back, done
    expect(c.kind).toBe("rewind");
    expect(c.others.map((e) => e.calls[0])).toEqual([moveB(45)]);
    expect(c.returning?.map((e) => e.calls[0])).toEqual([trimStart(45)]);
    const { conflictQuestion } = await import("../../src/ui/commands/defaults.js");
    expect(conflictQuestion(c, JSON.parse(file))).toEqual({
      title: "Rewind to before test's “Move Clip”?",
      body: [
        "Also undoes your “Move Clip”.",
        "Your “Trim Clip” comes back (undone after “Move Clip”).",
      ],
      action: "Rewind",
      cancel: "Cancel",
    });
    // re-review 3, m4: changes of one name and author are one line with their count, each line
    // its own (no two alike); past three lines the rest are counted
    const [moveOfB] = c.others;
    const [trim] = c.returning ?? [];
    if (!moveOfB || !trim) throw new Error("no entries");
    const save = { ...moveOfB, by: "outside" as const, calls: [] };
    const agents = { ...moveOfB, by: "agent:test" as const };
    const fixed = { ...moveOfB, calls: [trimStart(40)] };
    expect(
      conflictQuestion(
        {
          ...c,
          others: [moveOfB, save, moveOfB, save, agents, fixed, fixed],
          returning: [trim, trim],
        },
        JSON.parse(file),
      ).body,
    ).toEqual([
      "Also undoes your “Move Clip” ×2.",
      "Also undoes 2 saves by another program.",
      "Also undoes test's “Move Clip”.",
      "Also undoes 2 more changes.",
      "Your “Trim Clip” ×2 come back (undone after “Move Clip”).",
    ]);
    expect(file).toBe(was);
    expect(toasts()).toEqual([]);
  });

  it("Rewind goes back to the file before the agent's move: your trim's undo is taken back too", async () => {
    await knot();
    chooser(true);
    await h.undo("others");
    expect([title()?.from, title()?.duration]).toEqual([45, 15]);
    const b = JSON.parse(file).tracks[0].clips.find((c: { id: string }) => c.id === "b");
    expect(b.from).toBe(150);
    const done = h
      .historyEntries()
      .filter((e) => e.undoneSeq === undefined)
      .map((e) => e.calls[0]?.type);
    expect(done).toEqual(["addClip", "trimClip"]);
    // and from there, every undo goes through to the start
    for (let n = 0; n < 10 && h.canUndo("you"); n++) await h.undo("you");
    expect(JSON.parse(file).tracks[0].clips).toEqual([]);
    expect(toasts()).toEqual([]);
  });

  it("redo puts the agent's move back after the rewind", async () => {
    await knot();
    chooser(true);
    await h.undo("others");
    await h.redo("others");
    expect([title()?.from, title()?.duration]).toEqual([100, 15]);
  });
});

/**
 * Re-review 2, I2: an undo whose own calls a later change refuses (your move's undo would put the
 * title onto a clip the agent added there since) is no knot: Undo Both pulls only the change in
 * the way, never every change since.
 */
describe("a refused undo takes only what is in the way along (#282 fix round 3)", () => {
  const addAt = (id: string, from: number, track = "t1"): OperationCall => ({
    type: "addClip",
    payload: { track, clip: { id, component: "Rect", from, duration: 10, props: { w: 1, h: 1 } } },
  });
  const hOf = (clip: string, value: number): OperationCall => ({
    type: "setProp",
    payload: { clip, path: ["props", "h"], value },
  });
  const clips = () =>
    (
      JSON.parse(file) as {
        tracks: { id: string; clips: { id: string; from: number; props: { h: number } }[] }[];
      }
    ).tracks.flatMap((t) => t.clips.map((c) => [t.id, c.id, c.from, c.props.h]));

  it("undoing your move back onto the agent's new clip asks about that clip only", async () => {
    await you(addTitle(), addAt("far", 200, "t2"));
    await you(move(60));
    await agent(addAt("c", 40));
    await agent(hOf("far", 7));
    await you(hOf("far", 3));
    await agent(addAt("z", 0, "t2"));
    const asked = chooser(true);
    const moveEntry = h.historyEntries().find((e) => e.calls[0]?.type === "moveClip");
    await h.undoTo(moveEntry?.id ?? -1);
    expect(asked).toHaveBeenCalledTimes(1);
    const c = asked.mock.calls[0]?.[0] as Conflict;
    expect(c.kind).toBeUndefined();
    expect(c.others.map((e) => e.calls[0])).toEqual([addAt("c", 40)]);
    // the title is back at 40 and c is gone; your later h of far is undone with your move (it is
    // yours, back to the move), so far keeps the agent's 7; z stays
    expect(clips()).toEqual([
      ["t1", "title", 40, 1],
      ["t2", "z", 0, 1],
      ["t2", "far", 200, 7],
    ]);
    expect(toasts()).toEqual([]);
    // and from there everything still undoes to the start
    for (let n = 0; n < 10 && (h.canUndo("you") || h.canUndo("others")); n++)
      await h.undo(h.canUndo("others") ? "others" : "you");
    expect(clips()).toEqual([]);
  });
});

/**
 * Re-review 2, m2: a plan over thousands of writes runs on the page's thread. The undo shows the
 * history's busy state once its plan has taken about 200 ms (the app's root shows it as the
 * progress cursor), and an undo pressed again while it shows is dropped, never run twice.
 */
describe("a long undo plan shows it is busy (#282 fix round 3)", () => {
  it("busy after about 200 ms of planning, idle after; pressed again meanwhile, nothing more runs", async () => {
    await you(addTitle());
    for (let i = 0; i < 6; i++) await you(setH(i + 2));
    const seen: boolean[] = [];
    const off = h.subscribeHistory(() => seen.push(h.historyBusy()));
    // every reading of the clock is 50 ms later: the plan looks slow
    let now = 0;
    const clock = vi.spyOn(performance, "now").mockImplementation(() => (now += 50));
    let again: Promise<void> | undefined;
    const firstBusy = new Promise<void>((done) => {
      const offBusy = h.subscribeHistory(() => {
        if (!h.historyBusy() || again) return;
        // pressed again while it shows
        again = h.undoTo(h.historyEntries()[0]?.id ?? -1);
        offBusy();
        done();
      });
    });
    const run = h.undoTo(h.historyEntries()[0]?.id ?? -1);
    await firstBusy;
    await run;
    await again;
    clock.mockRestore();
    off();
    expect(seen).toContain(true);
    expect(h.historyBusy()).toBe(false);
    // one write: the undo of all seven, not a second one
    expect(metas.filter((m) => m.step === "undo")).toHaveLength(1);
    expect(title()).toBeUndefined();
  });

  it("a quick plan never shows busy", async () => {
    await you(addTitle());
    await you(setH(2));
    const seen: boolean[] = [];
    const off = h.subscribeHistory(() => seen.push(h.historyBusy()));
    await h.undo("you");
    off();
    expect(seen).not.toContain(true);
  });
});

/**
 * The class invariant, as a property (#282 fix rounds 1 and 2): random sequences of changes,
 * undos, redos and undoTo on both tracks, the questions answered at random. After every flip:
 * it changed the file, asked, or said why not (no silent failure), and a clip's `h`, its key
 * values, its length and each key's offset from its start changed only when a flipped entry can
 * change them (a move never can: it moves the keys with the start). At the end, undoing
 * everything (Undo Both or Undo All to every question) gives back the file the sequence started
 * from, with no redo needed (CLAUDE.md rule 3: every change stays undoable); redoing what can be
 * redone and undoing it all again does too. Seeded, so a failure names its sequence.
 *
 * Two generators: `narrow` (fix round 1's: one moving clip, moves, trims, key edits, `h`), kept
 * as it was so seeds 437 and 1332 replay the knots re-review 1 found; `wide` adds a second moving
 * clip, splits, added clips and tracks, merged nudges, the Timeline's multi-move (`moveClips`,
 * one or both clips, in time, across tracks or both), and saves by another program and by an
 * agent's `kinetic apply`.
 */
describe("any sequence undoes back to where it started (#282)", () => {
  // in the current version: an outside save's undo puts the whole document back, migrated
  const START = {
    ...DOC,
    schemaVersion: CURRENT_SCHEMA_VERSION,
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
  /** A hang bound; a wide run (`R282_SEEDS`) sets its own. */
  const HANG_MS = Number(process.env.R282_HANG_MS ?? 120_000);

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

  type AnyClip = {
    id: string;
    from: number;
    duration: number;
    props: Record<string, unknown>;
  };
  type AnyDoc = { tracks: { id: string; clips: AnyClip[] }[] };
  const clipIn = (doc: AnyDoc, id: string): AnyClip | undefined =>
    doc.tracks.flatMap((t) => t.clips).find((c) => c.id === id);
  const keysOf = (c: AnyClip): Key[] => {
    const v = c.props.w;
    return typeof v === "object" && v !== null && "keyframes" in v
      ? (v as { keyframes: Key[] }).keyframes
      : [];
  };
  /** What of a clip a flip may change only when a flipped entry can change it. */
  const facets = (c: AnyClip) => ({
    h: JSON.stringify(c.props.h),
    values:
      typeof c.props.w === "object"
        ? keysOf(c)
            .map((k) => `${k.id}:${JSON.stringify(k.value)}`)
            .sort()
            .join()
        : JSON.stringify(c.props.w),
    duration: c.duration,
    offsets: keysOf(c)
      .map((k) => `${k.id}:${k.frame - c.from}`)
      .sort()
      .join(),
  });
  /** Which facets an entry can change (`saved`: another process wrote anything). */
  function canChange(e: { calls: readonly OperationCall[]; saved?: true }): Set<string> {
    if (e.saved) return new Set(["h", "values", "duration", "offsets"]);
    const out = new Set<string>();
    for (const c of e.calls) {
      const p = c.payload as { path?: string[] };
      if (c.type === "setProp" && p.path?.[1] === "h") out.add("h");
      if (c.type === "setProp" && p.path?.[1] === "w") out.add("values");
      if (c.type === "setKeyframe" || c.type === "setAnimated") {
        out.add("values");
        out.add("offsets");
      }
      if (c.type === "trimClip") {
        out.add("duration");
        out.add("offsets");
        // a trim that cuts keys drops them: their values go with them
        out.add("values");
      }
      if (c.type === "splitClip") for (const f of ["values", "duration", "offsets"]) out.add(f);
    }
    return out;
  }

  /** Seeds whose undo needed a redo first, or never reached the start (each said why). */
  const blocked: number[] = [];

  async function sequence(seed: number, steps: number, gen: "narrow" | "wide"): Promise<void> {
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
        `seed ${seed} (${gen}): ${why}\n${log.join("\n")}\ntoasts:\n${said.join("\n")}\nentries:\n${rows.join("\n")}`,
      );
    };
    /** The file and which entries are done: what a flip changes (an undo and a redo of the same
        frames can leave the file as it was). */
    const state = () =>
      `${file}${h
        .historyEntries()
        .map((e) => `${e.id}:${e.undoneSeq ?? "-"}`)
        .join()}`;
    const keys = () => {
      const t = title();
      return t ? keysOf(t as unknown as AnyClip) : [];
    };
    const doneIds = () =>
      new Map(h.historyEntries().map((e) => [e.id, e.undoneSeq === undefined] as const));

    /** Per flip (m1): each clip's facets change only when a flipped entry can change them. */
    function checkFacets(before: string, done: Map<number, boolean>, what: string) {
      const now = doneIds();
      const flipped = h.historyEntries().filter((e) => done.get(e.id) !== now.get(e.id));
      const may = new Set(flipped.flatMap((e) => [...canChange(e)]));
      const a = JSON.parse(before) as AnyDoc;
      const b = JSON.parse(file) as AnyDoc;
      for (const id of ["title", "b"]) {
        const ca = clipIn(a, id);
        const cb = clipIn(b, id);
        if (!ca || !cb) continue;
        const fa = facets(ca);
        const fb = facets(cb);
        for (const f of ["h", "values", "duration", "offsets"] as const)
          if (fa[f] !== fb[f] && !may.has(f))
            fail(`${what}: ${f} of ${id} changed (${fa[f]} to ${fb[f]}) by a flip that can't`);
      }
    }

    /** A flip of `track` must change the file, ask, or toast, when it was possible. */
    async function flip(kind: "undo" | "redo" | "undoTo", track: "you" | "others", yes = false) {
      const can = kind === "redo" ? h.canRedo(track) : h.canUndo(track);
      const was = state();
      const before = file;
      const done = doneIds();
      const toastsWere = toasts();
      let asked = 0;
      h.setConflictChooser(async () => {
        asked++;
        return yes || r() < 0.5;
      });
      if (kind === "undoTo") {
        const open = h.historyEntries().filter((e) => e.undoneSeq === undefined);
        if (open.length === 0) return;
        const e = pick(open);
        log.push(`undoTo ${e.by} #${e.id}`);
        await h.undoTo(e.id);
      } else {
        log.push(`${kind} ${track}`);
        await (kind === "undo" ? h.undo(track) : h.redo(track));
      }
      checkFacets(before, done, `${kind} ${track}`);
      if (kind !== "undoTo" && !can) return;
      if (state() === was && asked === 0 && toasts() === toastsWere)
        fail(`${kind} ${track} did nothing and said nothing`);
    }

    /** Another process saves `edit` of the file; main tells it as `outsideChangeOf` does (an
        agent's `kinetic apply` with a note it proves, else another program). */
    function save(edit: (doc: AnyDoc) => void, agentNote: boolean) {
      const before = Buffer.from(file);
      const doc = JSON.parse(file) as AnyDoc;
      edit(doc);
      const text = `${JSON.stringify(doc, null, 2)}\n`;
      const c = outsideChangeOf(before, Buffer.from(text), agentNote);
      if (!c) return;
      file = text;
      writes++;
      h.recordOutside({
        write: writes,
        inverse: c.inverse,
        touched: c.touched,
        exact: { before: `h${writes - 1}`, after: `h${writes}` },
        ...(agentNote ? { by: "agent:Claude" as const } : {}),
      });
      // and the reload main sends after it, as the file watcher does
      h.gatePayload(payload(), (p) => store.useStore.getState().applyPayload(p));
    }

    let added = 0;
    for (let i = 0; i < steps; i++) {
      const by = r() < 0.5 ? "you" : "agent:test";
      const step = int(0, 9);
      const t = title();
      if (step <= 5 && t) {
        // the wide generator: half its changes come from its own kinds
        if (gen === "wide" && r() < 0.5) {
          const b = clipIn(JSON.parse(file) as AnyDoc, "b");
          const kind = int(0, 7);
          if (kind === 0 && b) {
            const call: OperationCall = {
              type: "moveClip",
              payload: { clip: "b", from: int(0, 200) },
            };
            log.push(`${by} ${JSON.stringify(call)}`);
            await h.applyBatch([call], { by });
          } else if (kind === 1 && t.duration > 1) {
            const call: OperationCall = {
              type: "splitClip",
              payload: { clip: "title", at: t.from + int(1, t.duration - 1) },
            };
            log.push(`${by} ${JSON.stringify(call)}`);
            await h.applyBatch([call], { by });
          } else if (kind === 2) {
            added++;
            const call: OperationCall =
              r() < 0.5
                ? {
                    type: "addClip",
                    payload: {
                      track: "t2",
                      clip: {
                        id: `c${added}`,
                        component: "Rect",
                        from: int(0, 250),
                        duration: 5,
                        props: { w: 1, h: 1 },
                      },
                    },
                  }
                : {
                    type: "addTrack",
                    payload: { track: { id: `n${added}`, name: "New", kind: "visual", clips: [] } },
                  };
            log.push(`${by} ${JSON.stringify(call)}`);
            await h.applyBatch([call], { by });
          } else if (kind === 3) {
            // merged nudges: two one-frame moves of one clip within the merge window
            const d = r() < 0.5 ? -1 : 1;
            for (const n of [1, 2]) {
              const call = move(Math.max(0, t.from + d * n));
              log.push(`${by} nudge ${JSON.stringify(call)}`);
              await h.applyBatch([call], { by, merge: "nudge:title" });
            }
          } else if (kind === 6) {
            // the Timeline's multi-move (moveClips): the clips there, by frames, tracks or both
            const doc = JSON.parse(file) as AnyDoc;
            const clips = ["title", "b"].filter((id) => clipIn(doc, id) && r() < 0.8);
            if (clips.length === 0) clips.push("title");
            const tracks = pick([0, 0, 1, -1]);
            const call: OperationCall = {
              type: "moveClips",
              payload: { clips, by: tracks === 0 ? int(-30, 30) || 1 : int(-30, 30), tracks },
            };
            log.push(`${by} ${JSON.stringify(call)}`);
            await h.applyBatch([call], { by });
          } else if (kind === 4 || kind === 5) {
            // a save by another process: a key's value, the title's h, or a whole-clip move of b
            const agentNote = kind === 4;
            const what = int(0, 2);
            const v = int(0, 9);
            const d = int(-10, 10);
            log.push(`${agentNote ? "kinetic apply" : "outside"} save ${what} ${v} ${d}`);
            save((doc) => {
              const c = clipIn(doc, "title");
              const cb = clipIn(doc, "b");
              if (what === 0 && c && keysOf(c).length > 0) (keysOf(c)[0] as Key).value = v;
              else if (what === 1 && c) c.props.h = v;
              else if (cb && cb.from + d >= 0) cb.from += d;
            }, agentNote);
          } else {
            const call = setH(int(2, 9));
            log.push(`${by} ${JSON.stringify(call)}`);
            await h.applyBatch([call], { by });
          }
          continue;
        }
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

    /** Undo everything, yes to every question: from any state, every undo goes through, so it
        ends with nothing left to undo (CLAUDE.md rule 3); a refused one fails the sequence. */
    async function undoAll(what: string): Promise<void> {
      for (let n = 0; n < 400; n++) {
        if (!h.canUndo("you") && !h.canUndo("others")) return;
        const track = h.canUndo("you") && (!h.canUndo("others") || r() < 0.5) ? "you" : "others";
        const was = state();
        await flip("undo", track, true);
        if (state() === was) {
          blocked.push(seed);
          fail(`${what}: undo ${track} was refused`);
        }
      }
      fail(`${what}: undo never ended`);
    }

    /** Redo everything the history still holds; a refused redo (it says so) tries the other
        track, and both refused ends it. */
    async function redoAll(): Promise<void> {
      for (let n = 0; n < 400; n++) {
        const was = state();
        for (const track of ["you", "others"] as const) {
          if (!h.canRedo(track)) continue;
          await flip("redo", track, true);
          if (state() !== was) break;
        }
        if (state() === was) return;
      }
    }

    /** The document with each track's clips in id order: a clip's place in its track's list
        says nothing (no two clips of a track overlap), and an undo that puts a clip back at its
        old index can't keep it when another clip's undo, out of order, took that index first
        (the same before #282). */
    const same = (a: string, b: string) => {
      const norm = (text: string) => {
        const d = JSON.parse(text) as AnyDoc;
        for (const t of d.tracks) t.clips.sort((x, y) => x.id.localeCompare(y.id));
        return d;
      };
      return isDeepStrictEqual(norm(a), norm(b));
    };
    await undoAll("undo all");
    if (!same(file, start))
      fail(`everything undone, but the file is not where it started:\n${file}`);
    // and back: redo everything the history still holds, then undo it all again
    await redoAll();
    await undoAll("undo all again");
    if (!same(file, start))
      fail(`everything undone again, but the file is not where it started:\n${file}`);
  }

  it(
    "seeded sequences (fix round 1's generator)",
    async () => {
      for (let seed = Number(process.env.R282_FROM ?? 1); seed <= SEEDS; seed++)
        await sequence(seed, STEPS, "narrow");
      expect(blocked).toEqual([]);
    },
    HANG_MS,
  );

  it(
    "seeded sequences (the wide generator)",
    async () => {
      for (let seed = Number(process.env.R282_FROM ?? 1); seed <= SEEDS; seed++)
        await sequence(seed, STEPS, "wide");
      expect(blocked).toEqual([]);
    },
    HANG_MS,
  );

  it(
    "the knots re-review 1 found (seeds 437 and 1332, 22 steps) undo back to the start",
    async () => {
      for (const seed of [437, 1332]) await sequence(seed, 22, "narrow");
      expect(blocked).toEqual([]);
    },
    HANG_MS,
  );
});

/**
 * What an undo costs as the history grows (re-review 1, N1): the steps stay until the project
 * closes, so a long agent session reaches thousands of writes, and planning an undo must not
 * read every write for every entry. One undo's budget is measured against the calibration loop
 * (helpers/relative-time), so a busy machine slows both alike; how the cost grows is counted in
 * calls (`callCounter`). The plan an undo makes is `undoToReach`'s (the same `closure` Undo runs
 * before it writes).
 */
describe("undo cost after many writes (#282 fix round 2)", () => {
  /** The spec's budget for one undo, as calibration loops. */
  const UNDO_BUDGET_LOOPS = 50 / CALIBRATION_DECK_MS;
  const WRITES = 2000;

  async function longSession(n = WRITES): Promise<void> {
    await you(addTitle(), anim(40), key(50, 5));
    for (let i = 0; i < n; i++) {
      if (i % 2) await you(setH(2 + (i % 7)));
      else await agent(move(41 + (i % 50)));
    }
  }

  it(
    "one undo after 2,000 writes plans within the budget",
    async () => {
      await longSession();
      const latest = h
        .historyEntries()
        .filter((e) => e.by === "agent:test")
        .at(-1);
      if (!latest) throw new Error("no agent entry");
      const reach = h.undoToReach(latest.id);
      expect([...reach.chosen]).toEqual([latest.id]);
      expect(reach.others.size).toBe(0);
      const cost = relativeCost(
        () => latest.id,
        (id) => h.undoToReach(id),
      );
      console.log(`undo plan, ${WRITES} writes: ${cost.toFixed(2)} calibration loops`);
      expect(cost).toBeLessThan(UNDO_BUDGET_LOOPS);
      // and it is right: the agent's last move goes back, your h stays
      const h0 = title()?.props.h;
      await h.undo("others");
      // the agent's moves go to 41 + (i % 50) at every even i: back to the one before the last
      expect(title()?.from).toBe(41 + ((WRITES - 4) % 50));
      expect(title()?.props.h).toBe(h0);
    },
    RELATIVE_COST_HANG_MS,
  );

  it(
    "undoing back to the first change (every entry, both tracks) costs in proportion to the writes",
    async () => {
      // every entry's calls are tried on the page's copy (as main will run them), so this plan
      // can't be under one undo's budget at any size; what it must not do is grow with the
      // square of the history (re-review 1 measured 1 s at 800 writes, 7 s at 1,600)
      const costAt = async (n: number) => {
        h.clearHistory();
        file = `${JSON.stringify(DOC, null, 2)}\n`;
        writes = 0;
        h.gatePayload(payload({ reason: "open", writes: 0 }), (p) =>
          store.useStore.getState().applyPayload(p),
        );
        await longSession(n);
        const first = h.historyEntries()[0];
        if (!first) throw new Error("no entry");
        const counter = callCounter();
        const reach = h.undoToReach(first.id);
        const calls = counter.take();
        counter.stop();
        expect(reach.chosen.size + reach.others.size).toBe(h.historyEntries().length);
        console.log(`undo-all plan, ${n} writes: ${calls} calls`);
        return calls;
      };
      const small = await costAt(WRITES / 4);
      const large = await costAt(WRITES);
      // four times the writes: about four times the calls (the square would be sixteen)
      expect(large / small).toBeLessThan(4.5);
      chooser(true);
      const first = h.historyEntries()[0];
      await h.undoTo(first?.id ?? 0);
      expect(JSON.parse(file).tracks[0].clips).toEqual([]);
    },
    RELATIVE_COST_HANG_MS,
  );
});

/**
 * Re-review 3: with thousands of writes, the History's preview planned at once while the panel
 * drew (N3: 1.8 s per row, again on every agent write), and every outside save restarted an undo's
 * plan (N4: with an agent saving every 300 ms an undo never ended, and presses were dropped
 * without a word, m3). The preview is made in slices after the drawing and kept while nothing
 * heard of since can change it; a save restarts a plan only when it can change it, and at most
 * once; a press dropped while busy says so once.
 */
describe("long histories while an agent saves (#282 fix round 4)", () => {
  const WRITES = 2000;
  async function longSession(n = WRITES): Promise<void> {
    await you(addTitle(), anim(40), key(50, 5));
    for (let i = 0; i < n; i++) {
      if (i % 2) await you(setH(2 + (i % 7)));
      else await agent(move(41 + (i % 50)));
    }
  }

  /** The agent saves `edit` of the file from another process (`kinetic apply`), told as main
      tells it, and the reload after it. */
  function agentSave(edit: (doc: { tracks: Record<string, unknown>[] }) => void): void {
    const before = Buffer.from(file);
    const doc = JSON.parse(file);
    edit(doc);
    file = `${JSON.stringify(doc, null, 2)}\n`;
    const c = outsideChangeOf(before, Buffer.from(file), true);
    if (!c) return;
    writes++;
    h.recordOutside({
      write: writes,
      inverse: c.inverse,
      touched: c.touched,
      exact: { before: `h${writes - 1}`, after: `h${writes}` },
      by: "agent:Claude",
    });
    h.gatePayload(payload({ reason: "reload", writes }), (p) =>
      store.useStore.getState().applyPayload(p),
    );
  }
  // counted per test: N3 renames too, and a count it left made N4 expect a rename that never came
  let renames = 0;
  beforeEach(() => {
    renames = 0;
  });
  /** A save of the second track's name: nothing an undo of the title reaches. */
  const renameTrackTwo = () =>
    agentSave((d) => {
      (d.tracks[1] as { name: string }).name = `Two ${++renames}`;
    });
  /** A save of the title's h: what an undo of your h changes reach. */
  const setTitleH = (v: number) =>
    agentSave((d) => {
      const c = (d.tracks[0] as { clips: { id: string; props: { h: number } }[] }).clips.find(
        (x) => x.id === "title",
      );
      if (c) c.props.h = v;
    });

  /** The plan of all 2,000 writes at once took 27.5 calibration loops (2026-12-23): in a Steam
      Deck's ms. It reads the clock about 3,500 times. */
  const PLAN_MS = 27.5 * CALIBRATION_DECK_MS;
  /** The spec's 50 ms for a page that stays responsive, as a share of that plan. */
  const BLOCK_BUDGET = 50 / PLAN_MS;

  /**
   * The longest stretch of work between two turns of the page, as a share of all the work in
   * `run`, setup and the final publication included (#314). Work is counted in calls
   * (`callCounter`) and the clock moves only when the plan reads it, so the slices end at the
   * same places on every machine. Wrap the real yield, leaving out what runs while it waits.
   */
  async function longestBlock(run: () => Promise<unknown>): Promise<number> {
    // beforeEach resets modules: spy on the same scheduler this history imported.
    const turns = await import("../../src/ui/history-turn.js");
    const next = turns.nextTurn;
    const counter = callCounter();
    const stretches: number[] = [];
    const turn = vi.spyOn(turns, "nextTurn").mockImplementation(async () => {
      stretches.push(counter.take());
      await next();
      counter.take();
    });
    let now = 0;
    const clock = vi.spyOn(performance, "now").mockImplementation(() => (now += PLAN_MS / 3500));
    // An independent timer must run beyond the initial deferral of makePreview. Merely
    // awaiting resolved promises between slices would still starve the page.
    let beats = 0;
    const timer = setInterval(() => beats++, 0);
    try {
      counter.take();
      await run();
      stretches.push(counter.take());
      expect(beats).toBeGreaterThan(1);
    } finally {
      clearInterval(timer);
      clock.mockRestore();
      turn.mockRestore();
      counter.stop();
    }
    return Math.max(...stretches) / stretches.reduce((a, b) => a + b);
  }
  const previewReady = (id: number) =>
    new Promise<void>((done) => {
      if (h.undoToPreview(id).others) return done();
      const off = h.subscribeUndoPreview(() => {
        if (!h.undoToPreview(id).others) return;
        off();
        done();
      });
    });

  it(
    "N3: the preview of the first row of 2,000 writes never blocks the page, and an agent's unrelated save keeps it",
    async () => {
      await longSession();
      const first = h.historyEntries()[0];
      if (!first) throw new Error("no entry");
      // reading it while drawing plans nothing: only the row's own track is known at once
      expect(h.undoToPreview(first.id).others).toBeUndefined();
      expect(h.undoToPreview(first.id).chosen.size).toBeGreaterThan(WRITES / 2 - 1);
      const block = await longestBlock(async () => {
        h.aimUndoPreview(first.id);
        await previewReady(first.id);
      });
      console.log(
        `preview of the first row, ${WRITES} writes: ${(block * 100).toFixed(1)} % of it at most`,
      );
      expect(block).toBeLessThan(BLOCK_BUDGET);
      // the same rows the undo takes
      expect(h.undoToPreview(first.id).others).toEqual(h.undoToReach(first.id).others);
      // an agent's save of something the plan doesn't reach: still ready, nothing planned again
      renameTrackTwo();
      expect(h.undoToPreview(first.id).others).toBeDefined();
      // one it reaches: planned again, in slices, and ready again
      setTitleH(9);
      expect(h.undoToPreview(first.id).others).toBeUndefined();
      const again = await longestBlock(async () => {
        h.aimUndoPreview(first.id);
        await previewReady(first.id);
      });
      console.log(`planned again after a save it reaches: ${(again * 100).toFixed(1)} % at most`);
      expect(again).toBeLessThan(BLOCK_BUDGET);
      h.aimUndoPreview(null);
    },
    RELATIVE_COST_HANG_MS,
  );

  it("N3: a preview gives the page a turn after an expensive entry (#314)", async () => {
    await you(addTitle());
    for (let i = 0; i < 12; i++) await you(setH(i + 2));
    const first = h.historyEntries()[0];
    if (!first) throw new Error("no entry");
    const turns = await import("../../src/ui/history-turn.js");
    const turn = vi.spyOn(turns, "nextTurn");
    // Each plan checkpoint costs over half a 60 Hz frame. Leave room for rendering and
    // input instead of starting another entry and spending the whole frame on planning.
    let now = 0;
    const clock = vi.spyOn(performance, "now").mockImplementation(() => (now += 9));
    try {
      h.aimUndoPreview(first.id);
      await previewReady(first.id);
      expect(turn.mock.calls.length).toBeGreaterThanOrEqual(h.historyEntries().length);
    } finally {
      h.aimUndoPreview(null);
      clock.mockRestore();
      turn.mockRestore();
    }
  });

  it("N4: a delayed unrelated save between scan chunks cannot hide the move at step 65", async () => {
    await agent(addTitle(), anim(40), key(50, 5));
    await you(key(50, 9, keyAt(50)));
    // Main made this save before the move, but the page hears of it during planning.
    const outside = vi.spyOn(h, "recordOutside").mockImplementationOnce(() => {});
    renameTrackTwo();
    const delayed = outside.mock.calls[0]?.[0];
    outside.mockRestore();
    if (!delayed) throw new Error("missing outside save");
    for (let i = 0; i < 65; i++) setTitleH(i + 2);
    await agent(move(100));
    for (let i = 0; i < 64; i++) setTitleH(i + 100);

    const asked = chooser(false);
    const turns = await import("../../src/ui/history-turn.js");
    let checkpoints = 0;
    const turn = vi.spyOn(turns, "nextTurn").mockImplementation(async () => {
      // The first checkpoint opens the one chosen entry. The second follows 64 later writes.
      if (++checkpoints === 2) h.recordOutside(delayed);
    });
    let now = 0;
    const clock = vi.spyOn(performance, "now").mockImplementation(() => (now += 9));
    try {
      await h.undo("you");
      expect(checkpoints).toBeGreaterThanOrEqual(3);
      expect(asked).not.toHaveBeenCalled();
      expect(w()).toEqual([
        [100, 1],
        [110, 5],
      ]);
      expect(title()?.props.h).toBe(163);
      expect(JSON.parse(file).tracks[1].name).toBe("Two 1");
    } finally {
      clock.mockRestore();
      turn.mockRestore();
    }
  });

  it("N3: no preview is made while an undo is planned; it is made once the undo ends", async () => {
    await you(addTitle());
    for (let i = 0; i < 6; i++) await you(setH(i + 2));
    const [added, second] = h.historyEntries();
    if (!added || !second) throw new Error("no entry");
    // every reading of the clock is 50 ms later: the plan looks slow and turns busy
    let now = 0;
    const clock = vi.spyOn(performance, "now").mockImplementation(() => (now += 50));
    let aimedWhileBusy = false;
    let readyWhileBusy = false;
    const off = h.subscribeUndoPreview(() => {
      if (h.historyBusy()) readyWhileBusy = true;
    });
    const offBusy = h.subscribeHistory(() => {
      if (!h.historyBusy() || aimedWhileBusy) return;
      aimedWhileBusy = true;
      h.aimUndoPreview(added.id);
    });
    // undoes every change but the first
    await h.undoTo(second.id);
    offBusy();
    expect(aimedWhileBusy).toBe(true);
    expect(readyWhileBusy).toBe(false);
    expect(h.undoToPreview(added.id).others).toBeUndefined();
    // made once the undo ended, for the row still aimed at
    await previewReady(added.id);
    clock.mockRestore();
    off();
    expect([...h.undoToPreview(added.id).chosen]).toEqual([added.id]);
    expect([...(h.undoToPreview(added.id).others ?? [])]).toEqual([]);
    h.aimUndoPreview(null);
  });

  it(
    "N4: undoTo the first of 2,000 writes ends while an agent saves other values every 300 ms",
    async () => {
      await longSession();
      const first = h.historyEntries()[0];
      if (!first) throw new Error("no entry");
      chooser(true);
      // the first save at the page's first turn, while the undo plans (its slices yield to it):
      // on a quick runner the undo ended before 300 ms, and no save came while it ran
      const opening = setTimeout(renameTrackTwo, 0);
      const timer = setInterval(renameTrackTwo, 300);
      try {
        const undone = h.undoTo(first.id);
        const r = await Promise.race([
          undone.then(() => "done"),
          // a hang bound: the reviewer saw it never end while the saves went on
          new Promise((res) => setTimeout(() => res("still busy"), 90_000)),
        ]);
        expect(r).toBe("done");
      } finally {
        clearTimeout(opening);
        clearInterval(timer);
      }
      expect(h.historyBusy()).toBe(false);
      // everything undone, the agent's saves kept
      expect(renames).toBeGreaterThan(0);
      expect(title()).toBeUndefined();
      expect(JSON.parse(file).tracks[1].name).toBe(`Two ${renames}`);
    },
    RELATIVE_COST_HANG_MS,
  );

  /**
   * Re-review 4, m7: the plan restarts at most once. Each turn the page gets while the undo
   * plans, the agent saves the title's h, which the undo reaches (`canChange`): every sliced
   * pass hears one. Counted by pass (`onPlanPass`): two passes in slices, then the last made at
   * once, which no save can interrupt; the undo ends while the saves still go on. Before the
   * bound, every save restarted the plan, so it ran until the saves stopped.
   */
  it("N4: saves of values the plan reaches restart it at most once, then it ends on the history as it is", async () => {
    await you(addTitle());
    for (let i = 0; i < 6; i++) await you(setH(i + 2));
    const first = h.historyEntries()[0];
    if (!first) throw new Error("no entry");
    chooser(true);
    const passes: PlanPass[] = [];
    const off = h.onPlanPass((p) => passes.push(p));
    // every reading of the clock is 50 ms later: each step of the plan yields a turn
    let now = 0;
    const clock = vi.spyOn(performance, "now").mockImplementation(() => (now += 50));
    const CAP = 200;
    let saves = 0;
    let savesAtEnd: number | undefined;
    let v = 100;
    const tick = () => {
      if (saves >= CAP) return;
      saves++;
      setTitleH(v++);
      setTimeout(tick, 0);
    };
    setTimeout(tick, 0);
    try {
      await h.undoTo(first.id).then(() => {
        savesAtEnd = saves;
      });
    } finally {
      off();
      clock.mockRestore();
    }
    // it ended while the saves went on, not because they stopped
    expect(savesAtEnd).toBeLessThan(CAP);
    // one plan: two passes in slices (each heard a save it reaches), then one at once
    expect(passes).toEqual([
      { plan: passes[0]?.plan, pass: 0, atOnce: false },
      { plan: passes[0]?.plan, pass: 1, atOnce: false },
      { plan: passes[0]?.plan, pass: 2, atOnce: true },
    ]);
    // the agent's saves of h heard of before the write were asked about and undone with it
    expect(title()).toBeUndefined();
    expect(h.historyBusy()).toBe(false);
    saves = CAP;
  });

  /**
   * Re-review 4, m6 (the reviewer's S5): a save heard of while the plan is made that moves
   * another clip into the spot the undo puts its clip back to is not in the plan's footprint
   * (`canChange`), so the plan was written as made and main refused it: "Couldn't save
   * project.json" for an undo that only needed asking. The plan's calls are tried on the page's
   * document right before the write; refused, it is planned again (the one restart), and the
   * undo asks to take the agent's save along.
   */
  it("m6: a save that moves another clip into the spot mid-plan makes the undo ask, never a save error", async () => {
    const addE: OperationCall = {
      type: "addClip",
      payload: {
        track: "t1",
        clip: { id: "e", component: "Rect", from: 200, duration: 6, props: { w: 1, h: 1 } },
      },
    };
    await you(addTitle(), addE);
    await you(move(100));
    for (let i = 0; i < 300; i++) await agent(setH(2 + (i % 5)));
    // every reading of the clock is 50 ms later: the plan looks slow, turns busy, and yields
    let now = 0;
    const clock = vi.spyOn(performance, "now").mockImplementation(() => (now += 50));
    let saved = false;
    const offBusy = h.subscribeHistory(() => {
      if (!h.historyBusy() || saved) return;
      saved = true;
      // told on the page's next turn, while the plan goes on
      setTimeout(() =>
        agentSave((d) => {
          const e = (d.tracks[0] as { clips: { id: string; from: number }[] }).clips.find(
            (c) => c.id === "e",
          );
          if (e) e.from = 45;
        }),
      );
    });
    const asked = chooser(true);
    try {
      await h.undo("you");
    } finally {
      offBusy();
      clock.mockRestore();
    }
    expect(saved).toBe(true);
    expect(toasts().map((t) => t.text)).toEqual([]);
    // asked to take the agent's save of e along: both undone, the title back at 40
    expect(asked).toHaveBeenCalledTimes(1);
    expect(title()?.from).toBe(40);
    const e = JSON.parse(file).tracks[0].clips.find((c: { id: string }) => c.id === "e");
    expect(e.from).toBe(200);
  });

  it("m3: a press dropped while busy says so once, naming the undo", async () => {
    await you(addTitle());
    for (let i = 0; i < 6; i++) await you(setH(i + 2));
    let now = 0;
    const clock = vi.spyOn(performance, "now").mockImplementation(() => (now += 50));
    const presses: Promise<void>[] = [];
    const offBusy = h.subscribeHistory(() => {
      if (!h.historyBusy() || presses.length > 0) return;
      presses.push(h.undo("you"), h.redo("you"), h.undoTo(h.historyEntries()[0]?.id ?? -1));
    });
    const run = h.undoTo(h.historyEntries()[0]?.id ?? -1);
    await run;
    await Promise.all(presses);
    offBusy();
    expect(presses).toHaveLength(3);
    expect(toasts().map((t) => t.text)).toEqual([
      "Still undoing “Add Clip”: try again when it ends",
    ]);
    // the next busy time says it again
    clock.mockRestore();
  });
});
