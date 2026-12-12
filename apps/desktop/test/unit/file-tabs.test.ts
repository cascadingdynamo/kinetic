/** The kit's FileTabs: where a key moves in the strip, each way it can stand. */
import { describe, expect, it } from "vitest";
import { fileTabKey } from "../../src/ui/look/kit/FileTabs.js";

describe("FileTabs keys", () => {
  it("Left and Right move along a row, wrapping; Home and End go to the ends", () => {
    expect(fileTabKey({ key: "ArrowRight" }, 2, 3)).toBe(0);
    expect(fileTabKey({ key: "ArrowLeft" }, 0, 3)).toBe(2);
    expect(fileTabKey({ key: "Home" }, 2, 3)).toBe(0);
    expect(fileTabKey({ key: "End" }, 0, 3)).toBe(2);
    expect(fileTabKey({ key: "ArrowDown" }, 0, 3)).toBeUndefined();
  });

  it("standing (Task 49), Up and Down move instead", () => {
    expect(fileTabKey({ key: "ArrowDown" }, 0, 3, "vertical")).toBe(1);
    expect(fileTabKey({ key: "ArrowUp" }, 0, 3, "vertical")).toBe(2);
    expect(fileTabKey({ key: "ArrowRight" }, 0, 3, "vertical")).toBeUndefined();
  });

  it("an arrow with a modifier, or an empty strip, is left alone", () => {
    expect(fileTabKey({ key: "ArrowRight", ctrlKey: true }, 0, 3)).toBeUndefined();
    expect(fileTabKey({ key: "ArrowRight" }, 0, 0)).toBeUndefined();
  });
});
