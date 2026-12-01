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

  it("blocks Date() without new, and the real Date via the prototype chain", () => {
    withSandbox(() => {
      expect(() => (Date as unknown as () => string)()).toThrow(ImpureCallError);
      expect((Object.getPrototypeOf(Date) as { now?: unknown }).now).toBeUndefined();
      expect(() => (new Date(0).constructor as DateConstructor).now()).toThrow(ImpureCallError);
      expect(Date.UTC(1970, 0, 1)).toBe(0);
      expect(new Date(5) instanceof Date).toBe(true);
    });
    expect(new Date(5).constructor).toBe(Date);
  });

  it("blocks crypto random sources", () => {
    const c = globalThis.crypto;
    withSandbox(() => {
      expect(() => c.getRandomValues(new Uint8Array(2))).toThrow(ImpureCallError);
      expect(() => c.randomUUID()).toThrow(ImpureCallError);
    });
    expect(c.randomUUID()).toMatch(/-/);
  });
});
