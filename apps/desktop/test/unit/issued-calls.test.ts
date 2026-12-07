/**
 * Main hands out the undo calls (#205): the page may run an internal operation (an undo step,
 * `replaceDocument`) only when main issued exactly that call to the open project.
 */
import { describe, expect, it } from "vitest";
import { IssuedCalls } from "../../src/main/issued-calls.js";

const restore = (value: unknown) => ({
  type: "restoreValue",
  payload: { clip: "c1", path: ["props", "size"], value },
});

describe("IssuedCalls", () => {
  it("allows an internal call main issued, and only that one", () => {
    const issued = new IssuedCalls();
    expect(issued.refusal([restore(1)])).toMatch(/restoreValue/);
    issued.remember([restore(1)]);
    expect(issued.refusal([restore(1)])).toBeNull();
    expect(issued.refusal([restore(2)])).toMatch(/restoreValue/);
  });

  it("a public call needs no issue; a mixed batch needs every internal call issued", () => {
    const issued = new IssuedCalls();
    const pub = { type: "moveClip", payload: { clip: "c1", from: 3 } };
    expect(issued.refusal([pub])).toBeNull();
    issued.remember([restore(1)]);
    expect(issued.refusal([pub, restore(1)])).toBeNull();
    expect(issued.refusal([restore(1), restore(3)])).toMatch(/restoreValue/);
  });

  it("key order in a payload doesn't matter; an unknown type is refused", () => {
    const issued = new IssuedCalls();
    issued.remember([{ type: "restoreValue", payload: { value: 1, clip: "c1", path: ["x"] } }]);
    expect(
      issued.refusal([{ type: "restoreValue", payload: { clip: "c1", path: ["x"], value: 1 } }]),
    ).toBeNull();
    expect(issued.refusal([{ type: "noSuchThing", payload: {} }])).toMatch(/noSuchThing/);
  });

  it("tells -0 from 0: an issued undo putting back a -0 is not one putting back 0 (#264)", () => {
    const issued = new IssuedCalls();
    issued.remember([restore(-0)]);
    expect(issued.refusal([restore(0)])).toMatch(/restoreValue/);
    expect(issued.refusal([restore(-0)])).toBeNull();
    issued.remember([restore([0, { a: 0 }])]);
    expect(issued.refusal([restore([-0, { a: 0 }])])).toMatch(/restoreValue/);
  });

  it("forgets everything when the project closes or another opens", () => {
    const issued = new IssuedCalls();
    issued.remember([restore(1)]);
    issued.clear();
    expect(issued.refusal([restore(1)])).not.toBeNull();
  });

  it("keeps a bounded number, the oldest dropped first", () => {
    const issued = new IssuedCalls(3);
    for (let i = 0; i < 5; i++) issued.remember([restore(i)]);
    expect(issued.refusal([restore(0)])).not.toBeNull();
    expect(issued.refusal([restore(4)])).toBeNull();
    // one used again counts as new
    issued.remember([restore(2)]);
    issued.remember([restore(5)]);
    expect(issued.refusal([restore(2)])).toBeNull();
  });
});
