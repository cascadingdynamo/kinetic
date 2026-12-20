/**
 * Task 16 review, round 1: an undo of a value whose prop the component no longer declares, asset
 * ids held inside list and object props (validation and removeAsset see them through one walker),
 * and the undo-impossible reason when the undo's own reason is a full sentence.
 */
import { BUILTIN_MODIFIERS, defineComponent, p, say } from "@kinetic/engine";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  applyOperation,
  createOperationContext,
  type ProjectDoc,
  registerOperation,
  validateProject,
} from "../src/index.js";
import { editingDoc } from "./fixtures.js";
import { testContext } from "./operation-kit.js";

type Obj = Record<string, unknown>;

const boxWith = (props: Parameters<typeof defineComponent>[0]["props"]) =>
  createOperationContext(
    new Map([["Box", defineComponent<unknown>({ name: "Box", props, draw: () => {} })]]),
  );

describe("restoreValue after the component changed", () => {
  it("undoes setProp of a prop the component has since dropped", () => {
    const before = boxWith({ size: p.number(), glow: p.number() });
    const after = boxWith({ size: p.number() });
    const r = applyOperation(
      editingDoc(),
      { type: "setProp", payload: { clip: "c1", path: ["props", "glow"], value: 3 } },
      before,
    );
    if ("problem" in r) throw new Error(r.problem);
    const u = applyOperation(r.doc, r.inverse, after);
    if ("problem" in u) throw new Error(`undo refused: ${u.problem}`);
    expect(u.doc).toEqual(editingDoc());
  });

  it("redoes it too: the value goes back under the dropped name, flagged as an unknown prop", () => {
    const before = boxWith({ size: p.number(), glow: p.number() });
    const after = boxWith({ size: p.number() });
    const r = applyOperation(
      editingDoc(),
      { type: "setProp", payload: { clip: "c1", path: ["props", "glow"], value: 3 } },
      before,
    );
    if ("problem" in r) throw new Error(r.problem);
    const u = applyOperation(r.doc, r.inverse, after);
    if ("problem" in u) throw new Error(u.problem);
    const redo = applyOperation(u.doc, u.inverse, after);
    if ("problem" in redo) throw new Error(`redo refused: ${redo.problem}`);
    expect(redo.doc).toEqual(r.doc);
  });
});

const Gal = defineComponent<unknown>({
  name: "Gal",
  props: {
    imgs: p.list(p.asset({ kind: "image" })),
    o: p.object({ src: p.asset({ kind: "font" }) }),
    rows: p.list(p.object({ pic: p.asset({ kind: "image" }) })),
    one: p.asset({ kind: "image" }),
  },
  draw: () => {},
});
const galCtx = () => createOperationContext(new Map([["Gal", Gal]]));

/** editingDoc with c2's own use of "pic" taken out and a Gal clip g1 holding `props`. */
function galDoc(props: Obj): ProjectDoc {
  const d = editingDoc();
  const t1 = (d.tracks as { clips: Obj[] }[])[0] as { clips: Obj[] };
  (t1.clips[1]?.props as Obj).img = "";
  t1.clips.push({ id: "g1", component: "Gal", from: 300, duration: 10, props });
  return d;
}

const USES: [string, Obj, string][] = [
  ["a list item", { imgs: ["pic"] }, "pic"],
  ["an object member", { o: { src: "font" } }, "font"],
  ["a member of an object in a list", { rows: [{ pic: "pic" }] }, "pic"],
  [
    "a key of a keyed asset",
    {
      one: {
        keyframes: [
          { id: "kg1", frame: 300, value: "" },
          { id: "kg2", frame: 305, value: "pic" },
        ],
      },
    },
    "pic",
  ],
];

describe("asset ids inside list and object props", () => {
  const registry = new Map([["Gal", Gal]]);
  for (const [name, props, id] of USES) {
    it(`removeAsset refuses an asset held in ${name}`, () => {
      const r = applyOperation(
        galDoc(props),
        { type: "removeAsset", payload: { asset: id } },
        galCtx(),
      );
      expect(r).toMatchObject({
        problem: `Asset "${id}" is used by clip "g1". Change or remove that clip first.`,
      });
    });

    it(`validation reports an unknown asset held in ${name}`, () => {
      const d = galDoc(props);
      d.assets = (d.assets as Obj[]).filter((a) => a.id !== id);
      const codes = validateProject(d, registry, BUILTIN_MODIFIERS).problems.map((x) => x.code);
      expect(codes).toContain("unknown-asset");
    });
  }

  it("validation reports an asset of the wrong kind in a list item", () => {
    const d = galDoc({ imgs: ["font"] });
    const codes = validateProject(d, registry, BUILTIN_MODIFIERS).problems.map((x) => x.code);
    expect(codes).toContain("asset-kind-mismatch");
  });
});

describe("the undo-impossible reason", () => {
  it("reads cleanly when the undo's reason is a full sentence", () => {
    registerOperation<{ n: number }>({
      type: "testUndoRefused",
      internal: true,
      schema: z.object({ n: z.number() }) as z.ZodType<{ n: number }>,
      validate: (_d, q) =>
        q.n === 2 ? say`Track "X" is locked. Unlock it to change its clips.` : null,
      apply: (d) => ({ ...d, touched: true }),
      invert: () => ({ type: "testUndoRefused", payload: { n: 2 } }),
    });
    const r = applyOperation(
      editingDoc(),
      { type: "testUndoRefused", payload: { n: 1 } },
      testContext(),
    );
    expect(r).toMatchObject({
      kind: "undo-impossible",
      refusal: { code: "testUndoRefused.undoImpossible" },
      problem:
        "This change couldn't be undone: track \"X\" is locked. Unlock it to change its clips. Kinetic can't write it back, so fix it in project.json.",
    });
  });
});
