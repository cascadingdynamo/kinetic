/**
 * The Inspector's Modifiers section, its model (`ui/panels/inspector/modifiers-model.ts`, plan
 * Task 32): a clip's modifiers as the list shows them, and the calls each action makes (add, move
 * up or down, reset, remove, on and off), each one batch.
 */
import { describe, expect, it } from "vitest";
import {
  addCall,
  enableCall,
  indexPath,
  modifiersOf,
  moveCall,
  removeCall,
  resetCalls,
} from "../../src/ui/panels/inspector/modifiers-model.js";

const clip = {
  id: "box",
  modifiers: [
    { id: "m1", type: "Shadow", props: { blur: 4 } },
    { id: "m2", type: "Blur", enabled: false, props: {} },
    "junk",
    { id: "m3" },
  ],
};

describe("modifiersOf", () => {
  it("the clip's modifiers in order, each on unless it says off; malformed ones left out", () => {
    expect(modifiersOf(clip)).toEqual([
      { id: "m1", type: "Shadow", enabled: true },
      { id: "m2", type: "Blur", enabled: false },
    ]);
    expect(modifiersOf({ id: "x" })).toEqual([]);
  });
});

describe("the actions' calls", () => {
  it("add puts a new one of the type last; remove, on and off name it", () => {
    expect(addCall("box", "Blur")).toEqual({
      type: "addModifier",
      payload: { clip: "box", modifier: { type: "Blur" } },
    });
    expect(removeCall("box", "m1")).toEqual({
      type: "removeModifier",
      payload: { clip: "box", modifier: "m1" },
    });
    expect(enableCall("box", "m2", true)).toEqual({
      type: "setModifierEnabled",
      payload: { clip: "box", modifier: "m2", enabled: true },
    });
  });
  it("move up and down: the next place, none past either end", () => {
    const list = modifiersOf(clip);
    expect(moveCall("box", list, "m2", -1)).toEqual({
      type: "moveModifier",
      payload: { clip: "box", modifier: "m2", index: 0 },
    });
    expect(moveCall("box", list, "m1", -1)).toBeUndefined();
    expect(moveCall("box", list, "m2", 1)).toBeUndefined();
  });
  it("reset sets every value back to its default (a value with none is left)", () => {
    expect(
      resetCalls(
        clip,
        [
          { path: ["modifiers", "m1", "props", "blur"], default: 8 },
          { path: ["modifiers", "m1", "props", "color"], default: "#000000" },
          { path: ["modifiers", "m1", "props", "odd"], default: null },
        ],
        0,
      ),
    ).toEqual([
      {
        type: "setProp",
        payload: { clip: "box", path: ["modifiers", "m1", "props", "blur"], value: 8 },
      },
      {
        type: "setProp",
        payload: { clip: "box", path: ["modifiers", "m1", "props", "color"], value: "#000000" },
      },
    ]);
  });
});

describe("indexPath", () => {
  it("a modifier's id in a field path becomes its place, as project.json and findings use", () => {
    expect(indexPath(clip, ["modifiers", "m2", "props", "radius"])).toEqual([
      "modifiers",
      "1",
      "props",
      "radius",
    ]);
    expect(indexPath(clip, ["props", "w"])).toEqual(["props", "w"]);
    expect(indexPath(clip, ["modifiers", "gone", "props", "x"])).toEqual([
      "modifiers",
      "gone",
      "props",
      "x",
    ]);
  });
});
