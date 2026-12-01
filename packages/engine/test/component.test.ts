import { describe, expect, it } from "vitest";
import { defineComponent } from "../src/component.js";
import { p } from "../src/props.js";

describe("defineComponent", () => {
  it("rejects non-PascalCase", () => {
    expect(() => defineComponent({ name: "barChart", props: {}, draw: () => {} })).toThrow(
      /PascalCase/,
    );
  });
  it("accepts PascalCase", () => {
    const c = defineComponent({ name: "BarChart", props: { n: p.number() }, draw: () => {} });
    expect(c.name).toBe("BarChart");
  });
});
