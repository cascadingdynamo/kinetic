/**
 * `copyList`, the one way a list crosses the extension boundary (Task 30 review, C1): length read
 * once, each index once, into a fresh array; never the list's own methods.
 */
import { describe, expect, it } from "vitest";
import { copyList } from "../../src/ui/extension-host/copy-list.js";

describe("copyList", () => {
  it("copies by index into a fresh array", () => {
    const src = ["a", "b"];
    const r = copyList(src, 5);
    expect(r).toEqual({ list: ["a", "b"] });
    expect("list" in r && r.list).not.toBe(src);
  });

  it("ignores own methods and species constructors", () => {
    const src = ["a"] as string[] & { map?: unknown; constructor?: unknown };
    src.map = (() => ["evil"]) as never;
    src.constructor = { [Symbol.species]: Array };
    expect(copyList(src, 5)).toEqual({ list: ["a"] });
  });

  it("reads length once", () => {
    let reads = 0;
    const p = new Proxy(["a"], {
      get: (t, k, r) => (k === "length" ? (++reads === 1 ? 1 : 99) : Reflect.get(t, k, r)),
    });
    expect(copyList(p, 5)).toEqual({ list: ["a"] });
    expect(reads).toBe(1);
  });

  it("says not a list, too long, or not a list when reading throws", () => {
    expect(copyList("ab", 5)).toEqual({ problem: "notList" });
    expect(copyList({ length: 1, 0: "a" }, 5)).toEqual({ problem: "notList" });
    expect(copyList([1, 2, 3], 2)).toEqual({ problem: "tooLong", length: 3 });
    const p = new Proxy(["a"], {
      get: (t, k, r) => {
        if (k === "0") throw new Error("boom");
        return Reflect.get(t, k, r);
      },
    });
    expect(copyList(p, 5)).toEqual({ problem: "notList" });
  });
});
