import { describe, expect, it } from "vitest";
import { fontFamily } from "../../src/worker/font-family.js";

describe("fontFamily", () => {
  it("is deterministic and CSS-safe", () => {
    expect(fontFamily("title")).toBe("kinetic-font-7469746c65");
    expect(fontFamily("title")).toBe(fontFamily("title"));
    expect(fontFamily('ä "x"')).toMatch(/^kinetic-font-[0-9a-f]+$/);
  });

  it("never gives two different ids the same family", () => {
    // these collided when safe ids were used verbatim and others hex-encoded with an x prefix
    const ids = ["x2e", ".", "a_b", "a b", "A", "a", "", "kinetic-font-x"];
    expect(new Set(ids.map(fontFamily)).size).toBe(ids.length);
  });
});
