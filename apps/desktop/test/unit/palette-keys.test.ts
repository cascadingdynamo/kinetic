import { describe, expect, it } from "vitest";
import { isCloseKey } from "../../src/ui/palette/keys.js";

describe("isCloseKey", () => {
  it("is the key that opens the palette: Ctrl+K, or Cmd+K as commands match it", () => {
    expect(isCloseKey({ ctrlKey: true, metaKey: false, key: "k" })).toBe(true);
    expect(isCloseKey({ ctrlKey: false, metaKey: true, key: "K" })).toBe(true);
    expect(isCloseKey({ ctrlKey: false, metaKey: false, key: "k" })).toBe(false);
  });
});
