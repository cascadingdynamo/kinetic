/**
 * The selection slice (plan Task 24): the plain data in `shared/selection.ts`, its pure helpers,
 * and the store wiring in `ui/selection.ts` and `ui/store.ts`. Ids that leave the document leave
 * the selection after every document change: a payload, the history's optimistic view, and a
 * refusal that shows the document from before again.
 */

import {
  applyBatchToText,
  createOperationContext,
  type OperationCall,
  seededContext,
} from "@kinetic/project";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProjectBatchMeta, ProjectPayload } from "../../src/shared/bridge.js";
import {
  addToSelection,
  clearSelection,
  EMPTY_SELECTION,
  type ProjectSelection,
  primaryClip,
  pruneSelection,
  replaceSelection,
  sameSelection,
  toggleInSelection,
} from "../../src/shared/selection.js";

type History = typeof import("../../src/ui/history.js");
type Store = typeof import("../../src/ui/store.js");
type Sel = typeof import("../../src/ui/selection.js");

const key = (id: string, frame: number, value: number) => ({ id, frame, value });

function makeDoc() {
  return {
    schemaVersion: 3,
    settings: { width: 100, height: 100, fps: 30, durationFrames: 300, background: "#000000" },
    assets: [{ id: "a1", type: "audio", path: "a.wav" }],
    tracks: [
      {
        id: "t1",
        name: "One",
        kind: "visual",
        clips: [
          {
            id: "c1",
            component: "Rect",
            from: 0,
            duration: 10,
            props: { w: { keyframes: [key("k1", 0, 1), key("k2", 5, 2)] }, h: 1 },
            transform: { x: { keyframes: [key("k3", 0, 0)] } },
            modifiers: [
              { id: "m1", type: "Blur", props: { radius: { keyframes: [key("k4", 0, 1)] } } },
            ],
          },
          { id: "c2", component: "Rect", from: 20, duration: 10, props: { w: 2, h: 2 } },
          { id: "c3", component: "Rect", from: 40, duration: 5, props: {}, transform: 7 },
        ],
      },
      {
        id: "t2",
        name: "Sound",
        kind: "audio",
        clips: [{ id: "s1", asset: "a1", from: 0, duration: 10 }],
      },
    ],
  };
}
type Doc = ReturnType<typeof makeDoc>;
type Track = Doc["tracks"][number];
/** A track of the document (the test's own, so it is there). */
const trackOf = (d: Doc, i: number) => d.tracks[i] as Track;
/** A clip of the first track, as plain JSON to edit. */
const clipOf = (d: Doc, i: number) => trackOf(d, 0).clips[i] as unknown as Record<string, unknown>;

let file: string;
let refuseNext: boolean;
let writes: number;
let h: History;
let store: Store;
let sel: Sel;
let applyBatchSpy: ReturnType<typeof vi.fn>;

async function main(batch: OperationCall[], meta: ProjectBatchMeta) {
  if (refuseNext) {
    refuseNext = false;
    return { problem: { key: "project.write.hasErrors" }, reason: "refused for the test" };
  }
  const r = applyBatchToText(
    file,
    batch,
    seededContext(createOperationContext(null), meta.ids ?? []),
  );
  if ("problem" in r) return { problem: { key: "project.write.refused" }, reason: r.problem };
  file = r.text;
  writes++;
  return {
    inverse: r.inverse,
    touched: r.touched,
    write: writes,
    exact: { before: `h${writes - 1}`, after: `h${writes}` },
  };
}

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
const deliver = (p: ProjectPayload) => store.useStore.getState().applyPayload(p);
/** Main reads the file again (an outside edit, say) and sends it. */
function reload(edit: (d: Doc) => void) {
  const d = JSON.parse(file) as Doc;
  edit(d);
  file = `${JSON.stringify(d, null, 2)}\n`;
  deliver(payload());
}
function open(doc: Doc = makeDoc()) {
  file = `${JSON.stringify(doc, null, 2)}\n`;
  writes = 0;
  h.gatePayload(payload({ reason: "open", writes: 0 }), deliver);
}
const S = (s: Partial<ProjectSelection>): ProjectSelection => ({ ...EMPTY_SELECTION, ...s });

beforeEach(async () => {
  refuseNext = false;
  writes = 0;
  applyBatchSpy = vi.fn(main);
  vi.stubGlobal("window", {
    kinetic: {
      project: { applyBatch: applyBatchSpy },
      output: { append: vi.fn(async () => {}) },
    },
  });
  vi.resetModules();
  h = await import("../../src/ui/history.js");
  store = await import("../../src/ui/store.js");
  sel = await import("../../src/ui/selection.js");
});
afterEach(() => vi.unstubAllGlobals());

describe("pure helpers", () => {
  it("replace makes a selection of those ids only", () => {
    expect(replaceSelection({ clips: ["c2"] })).toEqual(S({ clips: ["c2"] }));
    expect(replaceSelection({ keyframes: ["k2", "k2"] })).toEqual(S({ keyframes: ["k2"] }));
  });

  it("a keyframe click keeps its clip: replace takes the whole next selection", () => {
    const next = replaceSelection({ clips: ["c1"], keyframes: ["k1"] });
    expect(next).toEqual(S({ clips: ["c1"], keyframes: ["k1"] }));
    expect(primaryClip(next)).toBe("c1");
    const fv = { clip: "c1", path: ["props", "w"] };
    expect(replaceSelection({ clips: ["c1", "c1"], track: "t1", focusedValue: fv })).toEqual(
      S({ clips: ["c1"], track: "t1", focusedValue: fv }),
    );
    expect(replaceSelection({})).toEqual(EMPTY_SELECTION);
  });

  it("add appends and keeps the rest; an id named again moves to the end", () => {
    const before = S({ clips: ["c1", "c2"], keyframes: ["k1"] });
    expect(addToSelection(before, "clips", ["c3"])).toEqual(
      S({ clips: ["c1", "c2", "c3"], keyframes: ["k1"] }),
    );
    expect(addToSelection(before, "clips", ["c1"]).clips).toEqual(["c2", "c1"]);
  });

  it("toggle removes a selected id and appends an unselected one", () => {
    const before = S({ clips: ["c1", "c2"] });
    expect(toggleInSelection(before, "clips", "c1").clips).toEqual(["c2"]);
    expect(toggleInSelection(before, "clips", "c3").clips).toEqual(["c1", "c2", "c3"]);
  });

  it("clear is the empty selection", () => {
    expect(clearSelection()).toEqual(EMPTY_SELECTION);
  });

  it("the primary clip is the last one added", () => {
    expect(primaryClip(EMPTY_SELECTION)).toBeUndefined();
    let s = replaceSelection({ clips: ["c1"] });
    expect(primaryClip(s)).toBe("c1");
    s = addToSelection(s, "clips", ["c2"]);
    expect(primaryClip(s)).toBe("c2");
    s = addToSelection(s, "clips", ["c1"]);
    expect(primaryClip(s)).toBe("c1");
    s = toggleInSelection(s, "clips", "c1");
    expect(primaryClip(s)).toBe("c2");
  });

  it("sameSelection compares by content", () => {
    const fv = { clip: "c1", path: ["props", "w"] };
    expect(
      sameSelection(
        S({ clips: ["c1"], focusedValue: fv }),
        S({ clips: ["c1"], focusedValue: { ...fv, path: ["props", "w"] } }),
      ),
    ).toBe(true);
    expect(sameSelection(S({ clips: ["c1", "c2"] }), S({ clips: ["c2", "c1"] }))).toBe(false);
    expect(sameSelection(S({ track: "t1" }), S({}))).toBe(false);
  });

  it("prune gives back the same object when every id is still there", () => {
    const s = S({ clips: ["c1"], keyframes: ["k1"], track: "t1" });
    expect(pruneSelection(s, makeDoc())).toBe(s);
    expect(pruneSelection(EMPTY_SELECTION, makeDoc())).toBe(EMPTY_SELECTION);
  });

  it("prune stops looking for keyframes once every selected one is found", () => {
    const d = makeDoc() as unknown as { tracks: { clips: Record<string, unknown>[] }[] };
    let reads = 0;
    const t0 = d.tracks[0] as { clips: Record<string, unknown>[] };
    // c2 comes after c1, which holds every selected key: its values are never read
    t0.clips[1] = new Proxy(t0.clips[1] as Record<string, unknown>, {
      get(target, prop, receiver) {
        if (prop === "transform" || prop === "props" || prop === "modifiers") reads++;
        return Reflect.get(target, prop, receiver);
      },
    });
    const s = S({ keyframes: ["k1", "k4"] });
    expect(pruneSelection(s, d)).toBe(s);
    expect(reads).toBe(0);
  });

  it("prune gives back the shared empty selection for any empty one", () => {
    expect(pruneSelection(S({ clips: [] }), makeDoc())).toBe(EMPTY_SELECTION);
    expect(pruneSelection(toggleInSelection(S({ clips: ["c1"] }), "clips", "c1"), null)).toBe(
      EMPTY_SELECTION,
    );
  });
});

describe("the store's selection", () => {
  beforeEach(() => open());

  it("starts empty and is set and read", () => {
    expect(sel.getProjectSelection()).toEqual(EMPTY_SELECTION);
    sel.setProjectSelection(S({ clips: ["c1"] }));
    expect(sel.getProjectSelection()).toEqual(S({ clips: ["c1"] }));
  });

  it("an equal selection set again does not notify; a different one notifies once", () => {
    const seen: ProjectSelection[] = [];
    const off = sel.subscribeProjectSelection((s) => seen.push(s));
    sel.setProjectSelection(S({ clips: ["c1"] }));
    sel.setProjectSelection(S({ clips: ["c1"] }));
    sel.setProjectSelection(S({ clips: ["c1", "c2"] }));
    off();
    sel.setProjectSelection(EMPTY_SELECTION);
    expect(seen).toEqual([S({ clips: ["c1"] }), S({ clips: ["c1", "c2"] })]);
  });

  it("other store changes and document changes that keep its ids do not notify", () => {
    sel.setProjectSelection(S({ clips: ["c1"] }));
    const fn = vi.fn();
    sel.subscribeProjectSelection(fn);
    store.useStore.getState().setFrame(5);
    reload((d) => {
      clipOf(d, 1).from = 40;
    });
    expect(fn).not.toHaveBeenCalled();
  });

  it("ids not in the document are never selected", () => {
    sel.setProjectSelection(S({ clips: ["c1", "nope"], keyframes: ["k9"], track: "t9" }));
    expect(sel.getProjectSelection()).toEqual(S({ clips: ["c1"] }));
  });

  it("a removed clip leaves the selection, and its keyframes and focused value with it", () => {
    sel.setProjectSelection(
      S({
        clips: ["c1", "c2"],
        keyframes: ["k1", "k3", "k4"],
        focusedValue: { clip: "c1", path: ["props", "w"] },
      }),
    );
    reload((d) => {
      trackOf(d, 0).clips.shift();
    });
    expect(sel.getProjectSelection()).toEqual(S({ clips: ["c2"] }));
  });

  it("a removed track leaves the selection, with the clips it held", () => {
    sel.setProjectSelection(S({ clips: ["c1", "s1"], track: "t2" }));
    reload((d) => {
      d.tracks.pop();
    });
    expect(sel.getProjectSelection()).toEqual(S({ clips: ["c1"] }));
  });

  it("a removed keyframe leaves the selection; the others stay", () => {
    sel.setProjectSelection(S({ keyframes: ["k1", "k2", "k3"] }));
    reload((d) => {
      (clipOf(d, 0).props as { w: { keyframes: unknown[] } }).w.keyframes.pop();
    });
    expect(sel.getProjectSelection()).toEqual(S({ keyframes: ["k1", "k3"] }));
  });

  it("a focused value goes when its path is gone, and stays while it only holds its default", () => {
    const at = (clip: string, ...path: string[]) => S({ focusedValue: { clip, path } });
    // a prop the clip doesn't set is still a value of the clip (its default)
    sel.setProjectSelection(at("c2", "props", "size"));
    expect(sel.getProjectSelection()).toEqual(at("c2", "props", "size"));
    sel.setProjectSelection(at("c2", "transform", "x"));
    expect(sel.getProjectSelection()).toEqual(at("c2", "transform", "x"));
    // not a value path, a transform key that doesn't exist, an audio clip: no value
    for (const bad of [
      at("c2", "props"),
      at("c2", "transform", "nope"),
      at("s1", "props", "w"),
      at("c1", "modifiers", "m9", "props", "radius"),
      // a reserved name and a transform that is not an object: the operations refuse both
      at("c2", "props", "__proto__"),
      at("c3", "transform", "x"),
    ]) {
      sel.setProjectSelection(bad);
      expect(sel.getProjectSelection()).toEqual(EMPTY_SELECTION);
    }
    // the modifier it names is removed
    sel.setProjectSelection(at("c1", "modifiers", "m1", "props", "radius"));
    expect(sel.getProjectSelection().focusedValue).toBeDefined();
    reload((d) => {
      delete clipOf(d, 0).modifiers;
    });
    expect(sel.getProjectSelection()).toEqual(EMPTY_SELECTION);
  });

  it("a clip removed in the history's optimistic view leaves the selection at once", async () => {
    sel.setProjectSelection(S({ clips: ["c1", "c2"], keyframes: ["k1"] }));
    expect(
      await h.applyBatch([{ type: "removeClip", payload: { clip: "c1" } }], { by: "you" }),
    ).toBe(true);
    expect(sel.getProjectSelection()).toEqual(S({ clips: ["c2"] }));
  });

  it("a refused removal brings the clip back but not its selection (ruling)", async () => {
    sel.setProjectSelection(S({ clips: ["c1", "c2"] }));
    let answer: () => void = () => {};
    const bridge = window.kinetic.project as unknown as { applyBatch: typeof main };
    bridge.applyBatch = vi.fn(
      (b: OperationCall[], m: ProjectBatchMeta) =>
        new Promise((resolve) => (answer = () => resolve(main(b, m)))),
    ) as never;
    refuseNext = true;
    const done = h.applyBatch([{ type: "removeClip", payload: { clip: "c1" } }], { by: "you" });
    await Promise.resolve();
    await Promise.resolve();
    expect(sel.getProjectSelection()).toEqual(S({ clips: ["c2"] }));
    answer();
    expect(await done).toBe(false);
    const shown = store.useStore.getState().project?.load.project as Doc;
    expect(trackOf(shown, 0).clips.map((c) => c.id)).toEqual(["c1", "c2", "c3"]);
    expect(sel.getProjectSelection()).toEqual(S({ clips: ["c2"] }));
  });

  it("selection changes make no history entry and never write the project", () => {
    sel.setProjectSelection(S({ clips: ["c1"] }));
    sel.setProjectSelection(S({ clips: ["c2"], keyframes: ["k1"], track: "t1" }));
    sel.setProjectSelection(EMPTY_SELECTION);
    expect(h.historyEntries()).toHaveLength(0);
    expect(h.canUndo()).toBe(false);
    expect(applyBatchSpy).not.toHaveBeenCalled();
    expect(writes).toBe(0);
  });

  it("an empty selection is always the shared one: emptying then closing notifies nobody", async () => {
    // the store's own copy of the module (the test reset the modules before importing it)
    const shared = await import("../../src/shared/selection.js");
    sel.setProjectSelection(S({ clips: ["c1"] }));
    sel.setProjectSelection(replaceSelection({ clips: [] }));
    expect(sel.getProjectSelection()).toBe(shared.EMPTY_SELECTION);
    sel.setProjectSelection(S({ clips: ["c1"] }));
    sel.setProjectSelection(toggleInSelection(sel.getProjectSelection(), "clips", "c1"));
    expect(sel.getProjectSelection()).toBe(shared.EMPTY_SELECTION);
    const fn = vi.fn();
    sel.subscribeProjectSelection(fn);
    store.useStore.getState().closeProject();
    expect(fn).not.toHaveBeenCalled();
  });

  it("closing the project clears the selection", () => {
    sel.setProjectSelection(S({ clips: ["c1"] }));
    store.useStore.getState().closeProject();
    expect(sel.getProjectSelection()).toEqual(EMPTY_SELECTION);
    // nothing open: nothing can be selected
    sel.setProjectSelection(S({ clips: ["c1"] }));
    expect(sel.getProjectSelection()).toEqual(EMPTY_SELECTION);
  });

  it("opening a project clears the selection, even one with the same ids", () => {
    sel.setProjectSelection(S({ clips: ["c1"] }));
    open();
    expect(sel.getProjectSelection()).toEqual(EMPTY_SELECTION);
  });

  it("a payload that can't be rendered keeps the last good project and the selection", () => {
    sel.setProjectSelection(S({ clips: ["c1"] }));
    deliver(payload({ load: null, problems: [] }));
    expect(sel.getProjectSelection()).toEqual(S({ clips: ["c1"] }));
  });
});
