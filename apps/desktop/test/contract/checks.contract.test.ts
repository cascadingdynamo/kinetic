/** Contract: api.checks.counts, api.checks.subscribe and api.registerCheckSource. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { checkCounts, listChecks } from "../../src/ui/checks/registry.js";
import { createKineticApi } from "../../src/ui/extension-api/host.js";
import type { ApiCheck, ApiCheckSource, Unregister } from "../../src/ui/extension-api/index.js";

const offs: Unregister[] = [];
afterEach(() => {
  for (const off of offs.splice(0)) off();
  vi.unstubAllGlobals();
});

/** A source whose checks the test can change; `set` reports the change. */
function source(id: string, checks: ApiCheck[] = []) {
  let list: readonly ApiCheck[] = checks;
  const listeners = new Set<() => void>();
  const src: ApiCheckSource = {
    id,
    get: () => list,
    subscribe(l) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  };
  return {
    src,
    listeners,
    set(next: ApiCheck[]) {
      list = next;
      for (const l of listeners) l();
    },
  };
}

const err = (message: string): ApiCheck => ({ severity: "error", message });
const warn = (message: string): ApiCheck => ({ severity: "warning", message });
const hint = (message: string): ApiCheck => ({ severity: "suggestion", message });

describe("api.checks.counts", () => {
  it("is { errors: 0, warnings: 0, suggestions: 0 } with no sources", () => {
    expect(createKineticApi("ext").checks.counts()).toEqual({
      errors: 0,
      warnings: 0,
      suggestions: 0,
    });
  });

  it("sums errors, warnings and suggestions across sources", () => {
    const api = createKineticApi("ext");
    offs.push(api.registerCheckSource(source("ext.a", [err("a1"), warn("a2")]).src));
    offs.push(api.registerCheckSource(source("ext.b", [err("b1"), err("b2")]).src));
    offs.push(api.registerCheckSource(source("ext.c", [hint("c1"), hint("c2")]).src));
    expect(api.checks.counts()).toEqual({ errors: 3, warnings: 1, suggestions: 2 });
    // The same object until something changes (safe as a React snapshot).
    expect(api.checks.counts()).toBe(api.checks.counts());
  });
});

describe("api.checks.subscribe", () => {
  it("fires when a source reports a change", () => {
    const api = createKineticApi("ext");
    const a = source("ext.a");
    offs.push(api.registerCheckSource(a.src));
    const before = api.checks.counts();
    const spy = vi.fn();
    const off = api.checks.subscribe(spy);
    a.set([err("now broken")]);
    expect(spy).toHaveBeenCalledOnce();
    expect(api.checks.counts()).not.toBe(before);
    expect(api.checks.counts()).toEqual({ errors: 1, warnings: 0, suggestions: 0 });
    off();
    a.set([]);
    expect(spy).toHaveBeenCalledOnce();
  });
});

describe("api.registerCheckSource", () => {
  it("adds the source's checks in registration order, tagged with the source id", () => {
    const api = createKineticApi("ext");
    const open = () => {};
    offs.push(api.registerCheckSource(source("ext.b", [warn("b1")]).src));
    offs.push(
      api.registerCheckSource(
        source("ext.a", [
          {
            severity: "error",
            message: "a1",
            code: "c",
            where: "w",
            group: { id: "g", title: "G" },
            open,
          },
          warn("a2"),
        ]).src,
      ),
    );
    expect(listChecks()).toEqual([
      { severity: "warning", message: "b1", sourceId: "ext.b" },
      {
        severity: "error",
        message: "a1",
        code: "c",
        where: "w",
        group: { id: "g", title: "G" },
        open,
        sourceId: "ext.a",
      },
      { severity: "warning", message: "a2", sourceId: "ext.a" },
    ]);
    expect(listChecks()).toBe(listChecks());
  });

  it("a source whose get() throws is skipped and the other sources still show", () => {
    const send = vi.fn();
    vi.stubGlobal("window", { kinetic: { diagnostics: { send } } });
    const api = createKineticApi("ext");
    offs.push(
      api.registerCheckSource({
        id: "ext.broken",
        get: () => {
          throw new Error("boom");
        },
        subscribe: () => () => {},
      }),
    );
    const ok = source("ext.ok", [err("still here")]);
    offs.push(api.registerCheckSource(ok.src));
    expect(listChecks().map((p) => [p.sourceId, p.message])).toEqual([["ext.ok", "still here"]]);
    expect(checkCounts()).toEqual({ errors: 1, warnings: 0, suggestions: 0 });
    // Logged once per change, not on every read.
    listChecks();
    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0]?.[0]).toMatchObject({
      type: "log",
      payload: {
        level: "warn",
        proc: "ui",
        msg: "check source failed",
        data: { source: "ext.broken" },
      },
    });
    ok.set([]);
    listChecks();
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("a source whose get() returns junk is skipped and the other sources still show", () => {
    const send = vi.fn();
    vi.stubGlobal("window", { kinetic: { diagnostics: { send } } });
    const api = createKineticApi("ext");
    const junk: unknown[] = [
      "not a list",
      null,
      [null],
      [7],
      [{ severity: "fatal", message: "x" }],
      [{ severity: "error" }],
      [{ severity: "warning", message: 3 }],
      [{ severity: "error", message: "fine" }, "junk"],
      // a group must be { id: string, title: string }
      [{ severity: "error", message: "x", group: { id: 1, title: "G" } }],
      [{ severity: "error", message: "x", group: { id: "g", title: 2 } }],
      [{ severity: "error", message: "x", group: { id: "g" } }],
      [{ severity: "error", message: "x", group: null }],
      [{ severity: "error", message: "x", group: "g" }],
    ];
    junk.forEach((value, i) => {
      offs.push(
        api.registerCheckSource({
          id: `ext.junk${i}`,
          get: () => value as readonly ApiCheck[],
          subscribe: () => () => {},
        }),
      );
    });
    const ok = source("ext.ok", [warn("still here")]);
    offs.push(api.registerCheckSource(ok.src));
    expect(listChecks().map((p) => [p.sourceId, p.message])).toEqual([["ext.ok", "still here"]]);
    expect(checkCounts()).toEqual({ errors: 0, warnings: 1, suggestions: 0 });
    // Each junk source is logged once for this version, not on every read.
    listChecks();
    expect(send).toHaveBeenCalledTimes(junk.length);
    expect(send.mock.calls.map((c) => c[0].payload.data.source)).toEqual(
      junk.map((_, i) => `ext.junk${i}`),
    );
  });

  it("refuses an id outside the owner prefix", () => {
    const api = createKineticApi("ext");
    expect(() => api.registerCheckSource(source("other.src", [err("x")]).src)).toThrow(
      /must start with "ext\."/,
    );
    expect(listChecks()).toEqual([]);
  });

  it("unregister removes its checks", () => {
    const api = createKineticApi("ext");
    const a = source("ext.a", [err("a1")]);
    const off = api.registerCheckSource(a.src);
    const spy = vi.fn();
    offs.push(api.checks.subscribe(spy));
    off();
    expect(listChecks()).toEqual([]);
    expect(api.checks.counts()).toEqual({ errors: 0, warnings: 0, suggestions: 0 });
    expect(spy).toHaveBeenCalledOnce();
    // It stopped listening to the source too.
    expect(a.listeners.size).toBe(0);
    off(); // a second call does nothing
    expect(spy).toHaveBeenCalledOnce();
  });
});
