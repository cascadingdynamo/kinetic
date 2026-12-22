import { p } from "@kinetic/engine";
import { expect, it } from "vitest";
import { replayDraft, stageDraft } from "../src/draft-replay.js";
import {
  addChanged,
  applyBatch,
  applyBatchToText,
  exampleProject,
  type OperationCall,
  type ProjectDoc,
} from "../src/index.js";
import { touchedValues } from "../src/touched.js";
import { minimal } from "./fixtures.js";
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

it("an approval of the first title cannot approve a later overwrite", () => {
  const base = baseProject();
  const current = run(base, prop("text", "Current")).doc;
  const first = prop("text", "Title 1");
  const last = prop("text", "Title 2");
  const size = prop("size", 72);
  const initial = replay(
    base,
    current,
    [{ call: first }, { call: last }, { call: size }],
    noNewIds(),
  );
  expect(initial.changes.map((c) => c.status)).toEqual(["conflict", "blocked", "selected"]);
  const conflict = initial.changes[0];
  if (conflict?.status !== "conflict") throw new Error("expected first title conflict");
  const approved = { call: first, choice: conflict.field };
  const once = replay(base, current, [approved, { call: last }, { call: size }], noNewIds());
  expect(once.calls).toEqual([first, size]);
  expect(once.doc).toEqual(run(current, first, size).doc);
  const next = once.changes[1];
  if (next?.status !== "conflict") throw new Error("expected another title conflict");
  expect(next.field).toMatchObject({ current: "Title 1", proposed: "Title 2" });
  const both = [approved, { call: last, choice: next.field }, { call: size }];
  const twice = replay(base, current, both, noNewIds());
  expect(twice.doc).toEqual(run(current, last, size).doc);
  expect(run(twice.doc, ...twice.inverse).doc).toEqual(current);
  const latest = run(current, prop("text", "Newer")).doc;
  const stale = replay(base, latest, both, noNewIds());
  expect(stale.calls).toEqual([size]);
  expect(stale.doc).toEqual(run(latest, size).doc);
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

function stage(...args: Parameters<typeof stageDraft>) {
  const result = stageDraft(...args);
  if ("problem" in result) throw new Error(result.problem);
  return result;
}

it("records each call's generated ids and appends edits to that same draft in one undo", () => {
  const base = exampleProject();
  const ctx = testContext();
  const split = { type: "splitClip", payload: { clip: "title", at: 45 } };
  const edit = prop("text", "Second half", "c_4");
  const first = stage(base, [split, edit], ctx);
  expect(first.steps).toEqual([{ call: split, ids: ["k_1", "m_2", "m_3", "c_4"] }, { call: edit }]);
  const earlier = structuredClone(first);
  const disable = {
    type: "setModifierEnabled",
    payload: { clip: "c_4", modifier: "m_3", enabled: false },
  };
  const next = stage(first.doc, [disable, add()], ctx);
  expect(next.steps).toEqual([{ call: disable }, { call: add(), ids: ["c_5"] }]);
  expect(first).toEqual(earlier);
  expect(base).toEqual(exampleProject());
  const batch = replay(base, base, [...first.steps, ...next.steps], noNewIds());
  expect(batch.doc).toEqual(next.doc);
  expect(batch.calls).toEqual([split, edit, disable, add()]);
  expect(batch.ids).toEqual(["k_1", "m_2", "m_3", "c_4", "c_5"]);
  const undo = run(batch.doc, ...batch.inverse);
  expect(undo.doc).toEqual(base);
  expect(run(undo.doc, ...undo.inverse).doc).toEqual(next.doc);
});

it("records skipped id collisions so the next call still targets the right clip", () => {
  const base = run(baseProject(), font("fonts/Extra.ttf", "c_1")).doc;
  const edit = prop("text", "Added title", "c_2");
  const staged = stage(base, [add(), edit], testContext());
  expect(staged.steps).toEqual([{ call: add(), ids: ["c_1", "c_2"] }, { call: edit }]);
  expect(staged.doc).toEqual(run(base, add("c_2"), edit).doc);
  expect(replay(base, base, staged.steps, noNewIds()).doc).toEqual(staged.doc);
});

it("leaves nothing to append for an unchanged batch and keeps only real proposals", () => {
  const base = baseProject();
  const same = prop("text", "Hello");
  const edit = prop("text", "New title");
  for (const calls of [[], [same], [edit, same]]) {
    expect(stage(base, calls, noNewIds())).toEqual({ doc: base, steps: [] });
  }
  expect(stage(base, [same, edit], noNewIds())).toEqual({
    doc: run(base, edit).doc,
    steps: [{ call: edit }],
  });
});

it("saves the reviewed change from frame -0 to 0 and restores the exact text on undo", () => {
  const expected = JSON.stringify(exampleProject());
  const text = expected.replace('"frame":0', '"frame":-0');
  const base = JSON.parse(text) as ProjectDoc;
  const calls = [1, 0].map((frame) => ({
    type: "setKeyframe",
    payload: { clip: "title", path: ["props", "size"], key: "k_in", frame, value: 48 },
  }));
  const staged = stage(base, calls, noNewIds());
  const accepted = replay(base, base, staged.steps, noNewIds());
  expect(accepted.calls).toEqual(calls);
  const saved = applyBatchToText(text, accepted.calls, noNewIds());
  if ("problem" in saved) throw new Error(saved.problem);
  expect(saved.text).toBe(expected);
  expect(JSON.parse(saved.text)).toEqual(accepted.doc);
  const undo = applyBatchToText(saved.text, accepted.inverse, noNewIds());
  if ("problem" in undo) throw new Error(undo.problem);
  expect(undo.text).toBe(text);
  expect(applyBatchToText(undo.text, undo.inverse, noNewIds())).toMatchObject({ text: expected });
});

it("stages a change from -0 to 0 before a rename and detects a concurrent sign change", () => {
  const x = (value: number) => ({
    type: "setProp",
    payload: { clip: "title", path: ["transform", "x"], value },
  });
  const current = run(exampleProject(), x(0)).doc;
  const base = JSON.parse(JSON.stringify(current).replace('"x":0', '"x":-0')) as ProjectDoc;
  const rename = { type: "setTrackMeta", payload: { track: "main", name: "Titles" } };
  const staged = stage(base, [x(0), rename], noNewIds());
  expect(staged.steps).toEqual([{ call: x(0) }, { call: rename }]);
  expect(stage(current, [x(0), rename], noNewIds()).steps).toEqual([{ call: rename }]);
  const result = replay(base, current, [{ call: x(1) }], noNewIds());
  expect(result.calls).toEqual([]);
  expect(result.changes[0]).toMatchObject({
    status: "conflict",
    field: { current: 0, proposed: 1 },
  });
});

it("refuses an entire continuation at the failed call without changing the previous proposal", () => {
  const first = stage(baseProject(), [add()], testContext());
  const before = structuredClone(first);
  const calls = [prop("text", "New", "c_1"), prop("size", "invalid")];
  const batch = applyBatch(first.doc, calls, noNewIds());
  if (!("problem" in batch)) throw new Error("expected invalid size");
  const refused = stageDraft(first.doc, calls, noNewIds());
  expect(refused).toMatchObject({ at: batch.at, refusal: batch.refusal });
  expect(refused).not.toHaveProperty("doc");
  expect(refused).not.toHaveProperty("steps");
  expect(first).toEqual(before);
});

it("refuses internal operations, extra members, preferences and blocked changes before staging", () => {
  const base = baseProject();
  const edit = prop("text", "Draft");
  const unlock = { type: "setTrackMeta", payload: { track: "locked", locked: false } };
  for (const call of [
    ...run(base, edit).inverse,
    { ...edit, choice: "skip", ids: ["c_fake"] },
    { type: "setTrackMeta", payload: { track: "main", name: "Titles", choice: "skip" } },
    { type: "setProjectPref", payload: { id: "example.view.zoom", value: 2 } },
    unlock,
  ]) {
    const result = stageDraft(base, [edit, call], noNewIds());
    expect(result).toMatchObject({
      at: { index: 1, reason: expect.any(String) },
      refusal: { code: expect.any(String), message: expect.any(String) },
    });
    expect(result).not.toHaveProperty("steps");
    expect(result).not.toHaveProperty("doc");
  }
  expect(stageDraft(base, [unlock], noNewIds())).toMatchObject({
    problem: expect.stringMatching(/unlock/i),
  });
  expect(stageDraft(base, [unlock, prop("size", "invalid")], noNewIds())).toMatchObject({
    at: { index: 0, reason: expect.stringMatching(/unlock/i) },
  });
  expect(base).toEqual(baseProject());
});

it("refuses an id that the pinned replay cannot reproduce", () => {
  const result = stageDraft(baseProject(), [add()], { ...testContext(), newId: () => "wrong" });
  expect(result).toHaveProperty("problem");
  expect(result).not.toHaveProperty("steps");
});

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

it("follows only the net move and keeps other changes seen along the way", () => {
  const base = exampleProject();
  const seen = run(base, move, prop("text", "Creator")).doc;
  const current = run(base, { ...move, payload: { ...move.payload, from: 20 } }).doc;
  const steps = [{ call: key }, { call: prop("text", "Proposal") }];
  const result = replay(base, current, steps, noNewIds(), touchedValues(base, seen));
  expect(result.calls).toEqual([{ ...key, payload: { ...key.payload, frame: 30 } }]);
  expect(result.changes[1]).toMatchObject({ status: "conflict", field: { current: "Hello" } });
  expect(run(result.doc, ...result.inverse).doc).toEqual(current);
});

it("a hand-edited frame stops following a move without invalidating the whole clip", () => {
  const base = exampleProject();
  const current = run(base, move).doc;
  const manual = run(current, { ...key, payload: { ...key.payload, frame: 25, value: 96 } }).doc;
  const text = prop("text", "Proposal");
  const result = replay(
    base,
    current,
    [{ call: key }, { call: text }],
    noNewIds(),
    touchedValues(manual, current),
  );
  expect(result.changes.map((c) => c.status)).toEqual(["blocked", "selected"]);
  expect(result.calls).toEqual([text]);
});

it("still blocks a removed and restored clip after a whole move", () => {
  const base = exampleProject();
  const seen = run(base, move).doc;
  const removed = run(seen, { type: "removeClip", payload: { clip: "title" } }).doc;
  const observed = [...touchedValues(base, seen), ...touchedValues(seen, removed)];
  const steps = [{ call: key }, { call: prop("text", "Proposal") }];
  const result = replay(base, base, steps, noNewIds(), observed);
  expect(result.changes.map((c) => c.status)).toEqual(["blocked", "blocked"]);
});

it("follows a round trip for values but never for a stale move, trim or split", () => {
  const base = exampleProject();
  const middle = run(base, move).doc;
  const out = touchedValues(base, middle);
  const back = touchedValues(middle, base);
  for (const observed of [out, addChanged(out, back)]) {
    const text = prop("text", "Proposal");
    const values = replay(base, base, [{ call: key }, { call: text }], noNewIds(), observed);
    expect(values.calls).toEqual([key, text]);
    const split = { type: "splitClip", payload: { clip: "title", at: 45 } };
    for (const call of [move, trim, split]) {
      const staged = stageDraft(base, [call], testContext());
      if ("problem" in staged) throw new Error(staged.problem);
      const result = replay(base, base, staged.steps, noNewIds(), observed);
      expect(result.changes[0]?.status).toBe("blocked");
    }
  }
});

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
  { what: "move and trim", edits: [move, trim], whole: false },
  { what: "trim", edits: [trim], whole: false },
  {
    what: "new frame rate",
    edits: [{ type: "updateSettings", payload: { fps: 60 } }],
    whole: true,
  },
])(
  "blocks an ambiguous key after $what but allows an independent static value",
  ({ edits, whole }) => {
    const base = exampleProject();
    const current = run(base, ...edits).doc;
    const text = prop("text", "Clean");
    const other = prop("fill", "#112233", "box");
    // Frame 45 remains free and in range in all cases. Validation alone would accept it.
    const insert = {
      type: "setKeyframe",
      payload: { clip: "title", path: key.payload.path, frame: 45, value: 84 },
    };
    const result = replay(
      base,
      current,
      [{ call: insert, ids: ["k_new"] }, { call: text }, { call: other }],
      noNewIds(),
    );
    expect(result.changes.map((c) => c.status)).toEqual([
      "blocked",
      // a text for the whole clip isn't one for the part a trim left
      whole ? "selected" : "blocked",
      "selected",
    ]);
    expect(result.doc).toEqual(run(current, ...(whole ? [text] : []), other).doc);
  },
);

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

function font(path: string, id?: string): OperationCall {
  return { type: "addAsset", payload: { asset: { ...(id ? { id } : {}), type: "font", path } } };
}

function replaceCurrentFont(doc: ProjectDoc, id: "inter" | "heading") {
  return run(
    doc,
    prop("font", id === "inter" ? "heading" : "inter"),
    { type: "removeAsset", payload: { asset: id } },
    font("New.ttf", id),
    prop("font", id),
  ).doc;
}

it("invalidates a choice to clear a font when the reviewed font id now denotes another file", () => {
  const base = exampleProject();
  const current = run(base, prop("font", "inter")).doc;
  const clear = prop("font", "");
  const conflict = replay(base, current, [{ call: clear }], noNewIds()).changes[0];
  if (conflict?.status !== "conflict") throw new Error("expected font conflict");
  const approved = { call: clear, choice: conflict.field };
  expect(replay(base, current, [approved], noNewIds()).calls).toEqual([clear]);
  const latest = replaceCurrentFont(current, "inter");
  const observed = [...touchedValues(base, current), ...touchedValues(current, latest)];
  const text = prop("text", "Independent");
  const result = replay(base, latest, [approved, { call: text }], noNewIds(), observed);
  expect(result.changes[0]?.status).toBe("blocked");
  expect(result.calls).toEqual([text]);
  expect(run(result.doc, ...result.inverse).doc).toEqual(latest);
});

it("blocks a clean-looking font switch when only the original asset path changed", () => {
  const base = exampleProject();
  const current = replaceCurrentFont(base, "heading");
  expect(touchedValues(base, current)).toEqual([{ path: ["assets", "heading", "path"] }]);
  const result = replay(base, current, [{ call: prop("font", "inter") }], noNewIds());
  expect(result.changes[0]?.status).toBe("blocked");
  expect(result.calls).toEqual([]);
});

it("keeps the creator's changed title and accepts a reference to an unchanged asset", () => {
  const base = exampleProject();
  const current = run(base, font("Other.ttf", "a_other"), prop("text", "Current")).doc;
  const use = prop("font", "inter");
  const result = replay(
    base,
    current,
    [{ call: prop("text", "Draft") }, { call: use }],
    noNewIds(),
  );
  expect(result.calls).toEqual([use]);
  expect(result.doc).toEqual(run(current, use).doc);
  expect(run(result.doc, ...result.inverse).doc).toEqual(current);
});

it.each([
  { skip: false, path: "Theirs.ttf" },
  { skip: true, path: "Theirs.ttf" },
  { skip: true, path: "Mine.ttf" },
])("an omitted asset cannot redirect the font to $path (skipped $skip)", ({ skip, path }) => {
  const base = exampleProject();
  const current = run(base, font(path, "a_new")).doc;
  const text = prop("text", "a_new");
  const result = replay(
    base,
    current,
    [
      { call: font("Mine.ttf"), ids: ["a_new"], ...(skip ? { choice: "skip" as const } : {}) },
      { call: prop("font", "a_new") },
      { call: text },
    ],
    noNewIds(),
  );
  expect(result.changes.map((c) => c.status)).toEqual([
    skip ? "skipped" : "blocked",
    "blocked",
    "selected",
  ]);
  expect(result.calls).toEqual([text]);
  expect(result.doc).toEqual(run(current, text).doc);
});

it("blocks a missing or replaced asset, including a removal and re-add with unchanged bytes", () => {
  const base = exampleProject();
  const removed = run(base, { type: "removeAsset", payload: { asset: "inter" } }).doc;
  const replacement = run(removed, font("Theirs.ttf", "inter")).doc;
  const use = prop("font", "inter");
  for (const current of [removed, replacement, base]) {
    const observed = [...touchedValues(base, removed), ...touchedValues(removed, current)];
    const result = replay(base, current, [{ call: use }], noNewIds(), observed);
    expect(result.changes[0]?.status).toBe("blocked");
    expect(result.calls).toEqual([]);
  }
});

it("checks nested references by their declared kinds, leaving ordinary text alone", () => {
  const base = run(minimal(), font("Mine.ttf", "inter")).doc;
  const current = run(
    base,
    { type: "removeAsset", payload: { asset: "inter" } },
    font("Theirs.ttf", "inter"),
  ).doc;
  const props = {
    size: p.number(),
    rows: p.list(p.object({ font: p.asset({ kind: "font" }) })),
    fonts: p.list(p.asset({ kind: "font" }), { default: ["inter"] }),
    label: p.text(),
  };
  const ctx = { ...noNewIds(), components: new Map([["Box", { props }]]) };
  const text = prop("label", "inter", "c1");
  const rows = prop("rows", [{ font: "inter" }], "c1");
  const result = replay(base, current, [{ call: rows }, { call: text }], ctx);
  expect(result.calls).toEqual([text]);
  const initial = replay(base, base, [{ call: rows }], ctx);
  expect(initial.calls).toEqual([rows]);
  const latest = replay(current, current, [{ call: rows }], ctx).doc;
  const clear = prop("rows", [], "c1");
  const replaced = replay(initial.doc, latest, [{ call: clear }, { call: text }], ctx);
  expect(replaced.calls).toEqual([text]);
  const clearDefault = prop("fonts", [], "c1");
  expect(replay(base, current, [{ call: clearDefault }], ctx).calls).toEqual([]);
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
    expect(result).toMatchObject({ at: { index: 1, reason: expect.any(String) } });
    expect(result).not.toHaveProperty("doc");
  }
});

it("preserves the batch refusal and the original step index even after a skipped call", () => {
  const base = baseProject();
  const title = prop("text", "Draft");
  const invalid = prop("size", "invalid");
  const batch = applyBatch(base, [title, invalid], noNewIds());
  if (!("problem" in batch)) throw new Error("expected invalid size");
  const result = replayDraft(
    base,
    base,
    [{ call: title, choice: "skip" }, { call: invalid }],
    noNewIds(),
  );
  expect(result).toMatchObject({ at: batch.at, refusal: batch.refusal });
  expect(replayDraft(base, base, [{ call: invalid }], noNewIds())).not.toHaveProperty("at");
});
