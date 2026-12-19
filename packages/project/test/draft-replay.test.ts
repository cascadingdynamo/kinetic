import { expect, it } from "vitest";
import { replayDraft } from "../src/draft-replay.js";
import { applyBatch, exampleProject, type OperationCall, type ProjectDoc } from "../src/index.js";
import { touchedValues } from "../src/touched.js";
import { noNewIds, testContext } from "./operation-kit.js";

function run(doc: ProjectDoc, ...calls: OperationCall[]) {
  const result = applyBatch(doc, calls, noNewIds());
  if ("problem" in result) throw new Error(result.problem);
  return result;
}

function prop(name: string, value: unknown, clip = "title"): OperationCall {
  return { type: "setProp", payload: { clip, path: ["props", name], value } };
}

function baseProject() {
  return run(exampleProject(), {
    type: "setAnimated",
    payload: { clip: "title", path: ["props", "size"], animated: false, frame: 0 },
  }).doc;
}

function replay(...args: Parameters<typeof replayDraft>) {
  const result = replayDraft(...args);
  if ("problem" in result) throw new Error(result.problem);
  return result;
}

it("keeps the creator's new title, accepts the clean size and undoes back to that revision", () => {
  const base = baseProject();
  const size = prop("size", 72);
  const current = run(base, prop("text", "Creator")).doc;
  const result = replay(
    base,
    current,
    [{ call: prop("text", "Draft") }, { call: size }],
    noNewIds(),
  );

  expect(result.changes).toEqual([
    {
      status: "conflict",
      field: { clip: "title", path: ["props", "text"], current: "Creator", proposed: "Draft" },
    },
    { status: "selected" },
  ]);
  expect(result.calls).toEqual([size]);
  expect(result.doc).toEqual(run(current, size).doc);
  const undo = run(result.doc, ...result.inverse);
  expect(JSON.stringify(undo.doc)).toBe(JSON.stringify(current));
  expect(run(undo.doc, ...undo.inverse).doc).toEqual(result.doc);
});

it("accepts the reviewed field only until that field changes again", () => {
  const base = baseProject();
  const current = run(base, prop("text", "Creator")).doc;
  const title = prop("text", "Draft");
  const size = prop("size", 72);
  const first = replay(base, current, [{ call: title }], noNewIds()).changes[0];
  if (first?.status !== "conflict") throw new Error("expected title conflict");
  const steps = [{ call: title, choice: first.field }, { call: size }];
  const chosen = replay(base, current, steps, noNewIds());
  expect(chosen.changes[0]).toEqual({ status: "selected", field: first.field });
  expect(chosen.doc).toEqual(run(current, title, size).doc);
  expect(run(chosen.doc, ...chosen.inverse).doc).toEqual(current);
  const newer = run(current, prop("text", "Later")).doc;
  const checked = replay(base, newer, steps, noNewIds());
  expect(checked.calls).toEqual([size]);
  expect(checked.changes[0]).toMatchObject({ status: "conflict", field: { current: "Later" } });
  const revised = replay(
    base,
    current,
    [{ call: prop("text", "Revised"), choice: first.field }],
    noNewIds(),
  );
  expect(revised.calls).toEqual([]);
  expect(revised.changes[0]).toMatchObject({ status: "conflict", field: { proposed: "Revised" } });
});

it("replays in order without treating a prior selected edit as the creator's work", () => {
  const base = baseProject();
  const first = prop("text", "First");
  const last = prop("text", "Last");
  const result = replay(base, base, [{ call: first }, { call: last }], noNewIds());
  expect(result.calls).toEqual([first, last]);
  expect(result.doc).toEqual(run(base, last).doc);
  expect(run(result.doc, ...result.inverse).doc).toEqual(base);
});

it("omits skipped and originally empty edits even if replaying them would change the project", () => {
  const base = baseProject();
  const current = run(base, prop("text", "Updated")).doc;
  const result = replay(
    base,
    current,
    [{ call: prop("size", 72), choice: "skip" }, { call: prop("text", "Hello") }],
    noNewIds(),
  );
  expect(result.changes).toEqual([{ status: "skipped" }, { status: "unchanged" }]);
  expect(result).toMatchObject({ doc: current, calls: [], inverse: [] });
});

it("offers no history batch when the selection cancels itself", () => {
  const base = baseProject();
  const result = replay(
    base,
    base,
    [{ call: prop("text", "Draft") }, { call: prop("text", "Hello") }],
    noNewIds(),
  );
  expect(result).toMatchObject({ doc: base, calls: [], inverse: [] });
});

function add(id?: string): OperationCall {
  return {
    type: "addClip",
    payload: {
      track: "main",
      clip: {
        ...(id ? { id } : {}),
        component: "Text",
        from: 200,
        duration: 30,
        props: { text: "Added" },
      },
    },
  };
}

it("pins the ids of selected calls through planning, acceptance and redo", () => {
  const base = baseProject();
  const edit = prop("text", "Follow-up", "c_draft");
  const result = replay(
    base,
    base,
    [{ call: add(), ids: ["c_draft"] }, { call: edit }],
    noNewIds(),
  );
  expect(result.ids).toEqual(["c_draft"]);
  expect(result.doc).toEqual(run(base, add("c_draft"), edit).doc);
  const undo = run(result.doc, ...result.inverse);
  expect(undo.doc).toEqual(base);
  expect(run(undo.doc, ...undo.inverse).doc).toEqual(result.doc);
});

it.each([{ ids: [] }, { ids: ["invalid"] }, { ids: ["c_one", "c_two"] }])(
  "rejects an incomplete or inconsistent record of generated ids ($ids)",
  ({ ids }) => {
    const base = baseProject();
    expect(replayDraft(base, base, [{ call: add(), ids }], testContext())).toHaveProperty(
      "problem",
    );
  },
);

it.each([true, false])(
  "never redirects a dependent edit when an added id is taken (skipped %s)",
  (skip) => {
    const base = baseProject();
    const current = run(base, add("c_taken")).doc;
    const independent = prop("size", 72);
    const result = replay(
      base,
      current,
      [
        { call: add(), ids: ["c_taken"], ...(skip ? { choice: "skip" as const } : {}) },
        { call: prop("text", "Follow-up", "c_taken") },
        { call: independent },
      ],
      testContext(),
    );
    expect(result.changes.map((r) => r.status)).toEqual([
      skip ? "skipped" : "blocked",
      "blocked",
      "selected",
    ]);
    expect(result.calls).toEqual([independent]);
    expect(result.ids).toEqual([]);
    expect(result.doc).toEqual(run(current, independent).doc);
  },
);

it("a skipped add disables only the dependent changes", () => {
  const base = baseProject();
  const size = prop("size", 72);
  const result = replay(
    base,
    base,
    [
      { call: add(), ids: ["c_draft"], choice: "skip" },
      { call: prop("text", "Follow-up", "c_draft") },
      { call: size },
    ],
    noNewIds(),
  );
  expect(result.changes.map((r) => r.status)).toEqual(["skipped", "blocked", "selected"]);
  expect(result.calls).toEqual([size]);
});

const move = { type: "moveClip", payload: { clip: "title", from: 10 } };
const key = {
  type: "setKeyframe",
  payload: { clip: "title", path: ["props", "size"], key: "k_out", frame: 10, value: 100 },
};
const trim = { type: "trimClip", payload: { clip: "title", edge: "end", frame: 70 } };

it.each([true, false])(
  "follows a whole-clip move once and undoes to the moved keys (observed %s)",
  (observed) => {
    const base = exampleProject();
    const current = run(base, move).doc;
    const result = replay(
      base,
      current,
      [{ call: key }],
      noNewIds(),
      observed ? touchedValues(base, current) : [],
    );
    expect(result.calls).toEqual([{ ...key, payload: { ...key.payload, frame: 20 } }]);
    expect(run(result.doc, ...result.inverse).doc).toEqual(current);
  },
);

it("does not follow an omitted draft move as if it were the creator's move", () => {
  const base = exampleProject();
  const text = prop("text", "Clean");
  const result = replay(
    base,
    base,
    [
      { call: move, choice: "skip" },
      { call: { ...key, payload: { ...key.payload, frame: 20 } } },
      { call: text },
    ],
    noNewIds(),
  );
  expect(result.changes.map((r) => r.status)).toEqual(["skipped", "blocked", "selected"]);
  expect(result.calls).toEqual([text]);
});

it.each([
  { what: "move and trim", edits: [move, trim] },
  { what: "trim", edits: [trim] },
  { what: "new frame rate", edits: [{ type: "updateSettings", payload: { fps: 60 } }] },
])("blocks an ambiguous key after $what but allows an independent static value", ({ edits }) => {
  const base = exampleProject();
  const current = run(base, ...edits).doc;
  const text = prop("text", "Clean");
  // Frame 45 remains free and in range in all cases. Validation alone would accept it.
  const insert = {
    type: "setKeyframe",
    payload: { clip: "title", path: key.payload.path, frame: 45, value: 84 },
  };
  const result = replay(
    base,
    current,
    [{ call: insert, ids: ["k_new"] }, { call: text }],
    noNewIds(),
  );
  expect(result.changes.map((c) => c.status)).toEqual(["blocked", "selected"]);
  expect(result.doc).toEqual(run(current, text).doc);
});

it("never treats a changed keyframe or a moved clip's trim as a scalar opt-in", () => {
  const base = exampleProject();
  const current = run(base, { ...key, payload: { ...key.payload, value: 80 } }, move).doc;
  const result = replay(base, current, [{ call: key }, { call: trim }], noNewIds());
  expect(result.changes.map((c) => c.status)).toEqual(["blocked", "blocked"]);
  expect(result.calls).toEqual([]);
});

it("respects locks acquired during review and never unlocks tracks as part of replay", () => {
  const base = baseProject();
  const lock = { type: "setTrackMeta", payload: { track: "main", locked: true } };
  const current = run(base, lock).doc;
  const edit = { call: prop("text", "Draft") };
  const blocked = replay(base, current, [edit], noNewIds());
  expect(blocked.changes[0]).toMatchObject({
    status: "blocked",
    reason: expect.stringMatching(/lock/i),
  });
  expect(blocked.calls).toEqual([]);
  const unlock = { ...lock, payload: { ...lock.payload, locked: false } };
  const result = replay(current, current, [{ call: unlock }, edit], noNewIds());
  expect(result.calls).toEqual([]);
  expect(result.doc).toEqual(current);
});

it("retains evidence of a removed target even after a same-id replacement", () => {
  const base = baseProject();
  const removed = run(base, { type: "removeClip", payload: { clip: "title" } }).doc;
  const observed = touchedValues(base, removed);
  const result = replay(base, base, [{ call: prop("text", "Draft") }], noNewIds(), observed);
  expect(result.changes[0]?.status).toBe("blocked");
  expect(result.calls).toEqual([]);
});

it("refuses invalid drafts as a whole, including internal operations and settings", () => {
  const base = baseProject();
  const title = prop("text", "Draft");
  const inverse = run(base, title).inverse;
  for (const call of [
    ...inverse,
    prop("size", "invalid"),
    { type: "setProjectPref", payload: { id: "example.view.zoom", value: 2 } },
  ]) {
    const result = replayDraft(base, base, [{ call: title }, { call }], noNewIds());
    expect(result).toHaveProperty("problem");
    expect(result).not.toHaveProperty("doc");
  }
});
