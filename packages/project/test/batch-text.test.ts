/**
 * A batch on the file's text (`applyBatchToText`, plan Task 18): all or nothing, the undo calls in
 * reverse order, the values it touched, and the ids a page made given back to main so both sides
 * make the same clip (`recordingContext`, `seededContext`).
 */
import { describe, expect, it } from "vitest";
import {
  applyBatch,
  applyBatchToText,
  createOperationContext,
  type OperationCall,
  recordingContext,
  seededContext,
} from "../src/index.js";
import { minimal, registry } from "./fixtures.js";

const text = `${JSON.stringify(minimal(), null, 2)}\n`;
const ctx = () => createOperationContext(registry);

describe("applyBatchToText", () => {
  it("writes the batch, gives the undo calls and the touched values; the undo gives the bytes back", () => {
    const calls: OperationCall[] = [
      { type: "setProp", payload: { clip: "c1", path: ["props", "size"], value: 7 } },
      { type: "moveClip", payload: { clip: "c1", from: 5 } },
    ];
    const r = applyBatchToText(text, calls, ctx());
    if ("problem" in r) throw new Error(r.problem);
    expect(r.inverse).toHaveLength(2);
    expect(r.touched).toEqual([
      { clip: "c1", path: ["from"] },
      { clip: "c1", path: ["props", "size"] },
      // the move, named as a whole-clip move (#282)
      { clip: "c1", path: ["#shift", "5"] },
    ]);
    const back = applyBatchToText(r.text, r.inverse, ctx());
    if ("problem" in back) throw new Error(back.problem);
    expect(back.text).toBe(text);
  });

  it("one refused call refuses the whole batch, saying which", () => {
    const r = applyBatchToText(
      text,
      [
        { type: "moveClip", payload: { clip: "c1", from: 5 } },
        { type: "moveClip", payload: { clip: "nope", from: 5 } },
      ],
      ctx(),
    );
    expect(r).toMatchObject({ problem: expect.stringContaining("Change 2 of 2") });
  });

  it("a batch that changes nothing gives the same text and touches nothing", () => {
    const r = applyBatchToText(
      text,
      [{ type: "moveClip", payload: { clip: "c1", from: 0 } }],
      ctx(),
    );
    if ("problem" in r) throw new Error(r.problem);
    expect(r.text).toBe(text);
    expect(r.touched).toEqual([]);
  });
});

describe("ids made on the page are the ids main makes", () => {
  it("a recording context lists the ids it made; a seeded one makes them again", () => {
    const add: OperationCall = {
      type: "addClip",
      payload: { track: "t1", clip: { component: "Box", from: 100, duration: 10, props: {} } },
    };
    const rec = recordingContext(ctx());
    const page = applyBatch(minimal(), [add], rec.ctx);
    if ("problem" in page) throw new Error(page.problem);
    expect(rec.ids).toHaveLength(1);
    expect(rec.ids[0]).toMatch(/^c_/);
    const main = applyBatchToText(text, [add], seededContext(ctx(), rec.ids));
    if ("problem" in main) throw new Error(main.problem);
    expect(JSON.parse(main.text)).toEqual(page.doc);
  });

  it("seeded ids are used per kind, in order; a malformed one never", () => {
    const seeded = seededContext(ctx(), ["t_abc", "c_BAD!", "c1", "c_ok12345", "mk_goal1"]);
    expect(seeded.newId("c")).toBe("c_ok12345");
    expect(seeded.newId("c")).toMatch(/^c_[0-9a-z]{8}$/); // used up: random again
    expect(seeded.newId("t")).toBe("t_abc");
    expect(seeded.newId("mk")).toBe("mk_goal1");
  });

  it("an id a seeded context gives that the document holds is skipped (freshId)", () => {
    const add: OperationCall = {
      type: "addClip",
      payload: { track: "t1", clip: { component: "Box", from: 100, duration: 10, props: {} } },
    };
    const d = minimal();
    const r = applyBatch(d, [add], seededContext(ctx(), ["c_aaaa", "c_aaaa"]));
    if ("problem" in r) throw new Error(r.problem);
    const later: OperationCall = {
      type: "addClip",
      payload: { track: "t1", clip: { component: "Box", from: 200, duration: 10, props: {} } },
    };
    const again = applyBatch(r.doc, [later], seededContext(ctx(), ["c_aaaa"]));
    if ("problem" in again) throw new Error(again.problem);
    const ids = (again.doc.tracks as { clips: { id: string }[] }[])[0]?.clips.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids?.length);
  });
});
