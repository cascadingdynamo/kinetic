/**
 * Your changes and an agent's, undone in the other order through the page's history (#78): Undo
 * gives back exactly the project from before, with no question when there is nothing to ask.
 * P1: a call of the agent's batch that changed nothing (a trim to the frame the clip already ends
 * at) left an undo that re-applied it after you had undone yours. P2: removals undone out of
 * order put tracks and clips back at stale indexes. Main is faked by the real `applyBatchToText`
 * on an in-memory project.json, as in history.test.ts.
 */
import { BUILTIN_COMPONENTS } from "@kinetic/engine";
import {
  applyBatchToText,
  createOperationContext,
  type OperationCall,
  seededContext,
} from "@kinetic/project";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProjectBatchMeta, ProjectPayload } from "../../src/shared/bridge.js";

type History = typeof import("../../src/ui/history.js");
type Store = typeof import("../../src/ui/store.js");

let file = "";
let writes = 0;
let h: History;
let store: Store;
let asked = 0;

async function main(batch: OperationCall[], meta: ProjectBatchMeta) {
  const ctx = seededContext(createOperationContext(BUILTIN_COMPONENTS), meta.ids ?? []);
  const r = applyBatchToText(file, batch, ctx);
  if ("problem" in r) return { problem: { key: "project.write.refused" }, reason: r.problem };
  if (r.touched.length === 0) return { inverse: r.inverse, touched: [] };
  file = r.text;
  writes++;
  return { inverse: r.inverse, touched: r.touched, write: writes };
}

const clip = (id: string, from: number, more: object = {}) => ({
  id,
  component: "Box",
  from,
  duration: 30,
  props: {},
  ...more,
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
        clip("c1", 0),
        clip("c2", 60, {
          modifiers: [
            { id: "m1", type: "Shadow", props: {} },
            { id: "m2", type: "Blur", props: {} },
          ],
        }),
        clip("c3", 120),
      ],
    },
    { id: "t2", name: "Two", kind: "visual", clips: [] },
    { id: "t3", name: "Three", kind: "visual", clips: [] },
  ],
};

beforeEach(async () => {
  file = `${JSON.stringify(DOC, null, 2)}\n`;
  writes = 0;
  asked = 0;
  vi.stubGlobal("window", {
    kinetic: { project: { applyBatch: vi.fn(main) }, output: { append: vi.fn(async () => {}) } },
  });
  vi.resetModules();
  h = await import("../../src/ui/history.js");
  store = await import("../../src/ui/store.js");
  const p = {
    dir: "/p",
    name: "p",
    load: { project: JSON.parse(file), componentCode: "", assets: [] },
    problems: [],
    changed: ["project.json"],
    reason: "open",
    prefs: {},
    writes: 0,
  } as unknown as ProjectPayload;
  h.gatePayload(p, (x) => store.useStore.getState().applyPayload(x));
  h.setConflictChooser(async () => {
    asked++;
    return true;
  });
});
afterEach(() => vi.unstubAllGlobals());

const call = (type: string, payload: unknown): OperationCall => ({ type, payload });

async function run(by: "you" | `agent:${string}`, calls: OperationCall[]) {
  await h.applyBatch(calls, { by });
  await h.changesAnswered();
}

async function undo(track: "you" | "others") {
  await h.undo(track);
  await h.changesAnswered();
}

describe("undo out of order through the history (#78)", () => {
  it.each([
    ["a trim's end", call("trimClip", { clip: "c2", edge: "end", frame: 73 })],
    ["a trim's start", call("trimClip", { clip: "c2", edge: "start", frame: 69 })],
    ["the track order", call("reorderTracks", { order: ["t3", "t1", "t2"] })],
    ["a modifier's place", call("moveModifier", { clip: "c2", modifier: "m2", index: 0 })],
  ])(
    "the agent's batch repeating your change of %s: undoing both gives back the file (P1)",
    async (_n, c) => {
      const first = file;
      await run("you", [c]);
      await run("agent:bot", [call("setTrackMeta", { track: "t2", name: "Agent's" }), c]);
      await undo("you");
      await undo("others");
      expect(file).toBe(first);
      expect(asked).toBe(0);
    },
  );

  it("your and the agent's track removals undone in the other order: the layers as they were (P2)", async () => {
    const first = file;
    await run("you", [call("removeTrack", { track: "t1" })]);
    await run("agent:bot", [call("removeTrack", { track: "t3" })]);
    await undo("you");
    await undo("others");
    expect(file).toBe(first);
    expect(asked).toBe(0);
  });

  it("your and the agent's clip removals on one track undone in the other order (P2)", async () => {
    const first = file;
    await run("you", [call("removeClip", { clip: "c1" })]);
    await run("agent:bot", [call("removeClip", { clip: "c3" })]);
    await undo("you");
    await undo("others");
    expect(file).toBe(first);
    expect(asked).toBe(0);
  });

  it("removals of neighbours undone in the other order ask first, then come back in order (P2)", async () => {
    const first = file;
    await run("you", [call("removeTrack", { track: "t2" })]);
    await run("agent:bot", [call("removeTrack", { track: "t3" })]);
    await undo("you");
    expect(asked).toBe(1);
    expect(file).toBe(first);
  });
});
