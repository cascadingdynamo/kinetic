/**
 * The self-check still runs on every write: if the minimal edits ever gave a text that doesn't
 * read back as the operation's document (a writer bug), nothing is written and the reason says
 * so. The JSON edits are swapped for broken ones here to prove it.
 */
import { describe, expect, it, vi } from "vitest";

const mode = vi.hoisted(() => ({ break: "none" as "none" | "value" | "syntax" }));

vi.mock("../src/json-edit.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/json-edit.js")>();
  return {
    ...real,
    applyJsonEdits: (text: string, edits: Parameters<typeof real.applyJsonEdits>[1]) => {
      const r = real.applyJsonEdits(text, edits);
      if ("problem" in r || mode.break === "none") return r;
      return { text: mode.break === "value" ? r.text.replace('"Intro"', '"Outro"') : `${r.text},` };
    },
  };
});

const { applyOperationToText } = await import("../src/index.js");
const { editingDoc } = await import("./fixtures.js");
const { testContext } = await import("./operation-kit.js");

describe("the self-check after every write", () => {
  const start = `${JSON.stringify(editingDoc(), null, 2)}\n`;
  const call = { type: "moveClip", payload: { clip: "c2", from: 61 } };

  it("passes a correct write", () => {
    mode.break = "none";
    expect(applyOperationToText(start, call, testContext())).not.toHaveProperty("problem");
  });

  it("refuses a write that reads back as another document", () => {
    mode.break = "value";
    expect(applyOperationToText(start, call, testContext())).toMatchObject({
      problem: "The edit didn't give the expected file; nothing was written",
    });
  });

  it("refuses a write that isn't valid JSON", () => {
    mode.break = "syntax";
    expect(applyOperationToText(start, call, testContext())).toMatchObject({
      problem: "The edit didn't give valid JSON; nothing was written",
    });
  });
});
