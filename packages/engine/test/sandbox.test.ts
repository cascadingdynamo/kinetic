import { describe, expect, it } from "vitest";
import { ImpureCallError, withSandbox } from "../src/sandbox.js";

describe("withSandbox", () => {
  const g = globalThis as unknown as Record<string, unknown>;

  it("blocks impure calls and restores afterwards", () => {
    const random = Math.random;
    const now = Date.now;
    const dateDesc = Object.getOwnPropertyDescriptor(globalThis, "Date");
    withSandbox(() => {
      expect(() => Math.random()).toThrow(ImpureCallError);
      expect(() => Date.now()).toThrow(/Date\.now is not allowed in draw\(\)/);
      expect(() => new Date()).toThrow(ImpureCallError);
      expect(new Date(0).getTime()).toBe(0);
      expect(() => performance.now()).toThrow(ImpureCallError);
      expect(() => (g.setTimeout as () => void)()).toThrow(ImpureCallError);
      expect(() => (g.setInterval as () => void)()).toThrow(ImpureCallError);
      expect(() => (g.fetch as () => void)()).toThrow(ImpureCallError);
      expect(() => (g.requestAnimationFrame as () => void)()).toThrow(ImpureCallError);
      expect(() => new (g.XMLHttpRequest as new () => unknown)()).toThrow(ImpureCallError);
      expect(() => new (g.WebSocket as new () => unknown)()).toThrow(ImpureCallError);
      expect(() => (g.importScripts as () => void)()).toThrow(ImpureCallError);
    });
    expect(Math.random).toBe(random);
    expect(Date.now).toBe(now);
    expect(Object.getOwnPropertyDescriptor(globalThis, "Date")).toEqual(dateDesc);
    expect(typeof Date.now()).toBe("number");
    expect("importScripts" in globalThis).toBe(false);
  });

  it("message names the call and the alternative", () => {
    expect(() => withSandbox(() => Math.random())).toThrow(
      "Math.random is not allowed in draw(); use time.random(seed) / time.frame",
    );
  });

  it("restores even if fn throws, and returns fn's value", () => {
    const random = Math.random;
    expect(() =>
      withSandbox(() => {
        throw new Error("x");
      }),
    ).toThrow("x");
    expect(Math.random).toBe(random);
    expect(withSandbox(() => 5)).toBe(5);
  });

  it("is re-entrant: inner exit does not restore early", () => {
    const random = Math.random;
    withSandbox(() => {
      withSandbox(() => {});
      expect(() => Math.random()).toThrow(ImpureCallError);
      try {
        withSandbox(() => {
          throw new Error("inner");
        });
      } catch {}
      expect(() => Math.random()).toThrow(ImpureCallError);
    });
    expect(Math.random).toBe(random);
  });
});
