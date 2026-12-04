/** What the harness's `press` types for a key (test/integration/key-chars.ts), as a keyboard does. */
import { describe, expect, it } from "vitest";
import { charOf, keyFor } from "../integration/key-chars.js";

describe("charOf", () => {
  it("a printable key types its character; with Shift a capital or its shifted symbol", () => {
    expect(charOf("k")).toBe("k");
    expect(charOf("K")).toBe("k");
    expect(charOf("k", ["shift"])).toBe("K");
    expect(charOf("1", ["shift"])).toBe("!");
    expect(charOf("/", ["shift"])).toBe("?");
    expect(charOf("1")).toBe("1");
  });

  it("Ctrl, Alt or Meta held types nothing; Space and Enter type theirs; other keys nothing", () => {
    expect(charOf("k", ["control"])).toBeUndefined();
    expect(charOf("1", ["shift", "alt"])).toBeUndefined();
    expect(charOf("Space")).toBe(" ");
    expect(charOf("Enter")).toBe("\r");
    expect(charOf("Escape")).toBeUndefined();
  });
});

describe("keyFor: the press that types a character", () => {
  it("a symbol is its key with Shift, a capital the letter with Shift, a space the Space key", () => {
    expect(keyFor("!")).toEqual({ keyCode: "1", shift: true });
    expect(keyFor("A")).toEqual({ keyCode: "A", shift: true });
    expect(keyFor("a")).toEqual({ keyCode: "a", shift: false });
    expect(keyFor(" ")).toEqual({ keyCode: "Space", shift: false });
    expect(keyFor("-")).toEqual({ keyCode: "-", shift: false });
    // round trip: what keyFor presses, charOf types back
    for (const ch of "aZ !?_+:9")
      expect(charOf(keyFor(ch).keyCode, keyFor(ch).shift ? ["shift"] : [])).toBe(ch);
  });
});
