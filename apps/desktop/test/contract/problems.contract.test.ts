/** Contract: api.problems.counts, api.problems.subscribe and api.registerProblemSource. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { createKineticApi } from "../../src/ui/extension-api/host.js";
import type { ApiProblem, ApiProblemSource, Unregister } from "../../src/ui/extension-api/index.js";
import { listProblems, problemCounts } from "../../src/ui/problems/registry.js";

const offs: Unregister[] = [];
afterEach(() => {
  for (const off of offs.splice(0)) off();
  vi.unstubAllGlobals();
});

/** A source whose problems the test can change; `set` reports the change. */
function source(id: string, problems: ApiProblem[] = []) {
  let list: readonly ApiProblem[] = problems;
  const listeners = new Set<() => void>();
  const src: ApiProblemSource = {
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
    set(next: ApiProblem[]) {
      list = next;
      for (const l of listeners) l();
    },
  };
}

const err = (message: string): ApiProblem => ({ severity: "error", message });
const warn = (message: string): ApiProblem => ({ severity: "warning", message });

describe("api.problems.counts", () => {
  it("is { errors: 0, warnings: 0 } with no sources", () => {
    expect(createKineticApi("ext").problems.counts()).toEqual({ errors: 0, warnings: 0 });
  });

  it("sums errors and warnings across sources", () => {
    const api = createKineticApi("ext");
    offs.push(api.registerProblemSource(source("ext.a", [err("a1"), warn("a2")]).src));
    offs.push(api.registerProblemSource(source("ext.b", [err("b1"), err("b2")]).src));
    expect(api.problems.counts()).toEqual({ errors: 3, warnings: 1 });
    // The same object until something changes (safe as a React snapshot).
    expect(api.problems.counts()).toBe(api.problems.counts());
  });
});

describe("api.problems.subscribe", () => {
  it("fires when a source reports a change", () => {
    const api = createKineticApi("ext");
    const a = source("ext.a");
    offs.push(api.registerProblemSource(a.src));
    const before = api.problems.counts();
    const spy = vi.fn();
    const off = api.problems.subscribe(spy);
    a.set([err("now broken")]);
    expect(spy).toHaveBeenCalledOnce();
    expect(api.problems.counts()).not.toBe(before);
    expect(api.problems.counts()).toEqual({ errors: 1, warnings: 0 });
    off();
    a.set([]);
    expect(spy).toHaveBeenCalledOnce();
  });
});

describe("api.registerProblemSource", () => {
  it("adds the source's problems in registration order, tagged with the source id", () => {
    const api = createKineticApi("ext");
    const open = () => {};
    offs.push(api.registerProblemSource(source("ext.b", [warn("b1")]).src));
    offs.push(
      api.registerProblemSource(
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
    expect(listProblems()).toEqual([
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
    expect(listProblems()).toBe(listProblems());
  });

  it("a source whose get() throws is skipped and the other sources still show", () => {
    const send = vi.fn();
    vi.stubGlobal("window", { kinetic: { diagnostics: { send } } });
    const api = createKineticApi("ext");
    offs.push(
      api.registerProblemSource({
        id: "ext.broken",
        get: () => {
          throw new Error("boom");
        },
        subscribe: () => () => {},
      }),
    );
    const ok = source("ext.ok", [err("still here")]);
    offs.push(api.registerProblemSource(ok.src));
    expect(listProblems().map((p) => [p.sourceId, p.message])).toEqual([["ext.ok", "still here"]]);
    expect(problemCounts()).toEqual({ errors: 1, warnings: 0 });
    // Logged once per change, not on every read.
    listProblems();
    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0]?.[0]).toMatchObject({
      type: "log",
      payload: {
        level: "warn",
        proc: "ui",
        msg: "problem source failed",
        data: { source: "ext.broken" },
      },
    });
    ok.set([]);
    listProblems();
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
    ];
    junk.forEach((value, i) => {
      offs.push(
        api.registerProblemSource({
          id: `ext.junk${i}`,
          get: () => value as readonly ApiProblem[],
          subscribe: () => () => {},
        }),
      );
    });
    const ok = source("ext.ok", [warn("still here")]);
    offs.push(api.registerProblemSource(ok.src));
    expect(listProblems().map((p) => [p.sourceId, p.message])).toEqual([["ext.ok", "still here"]]);
    expect(problemCounts()).toEqual({ errors: 0, warnings: 1 });
    // Each junk source is logged once for this version, not on every read.
    listProblems();
    expect(send).toHaveBeenCalledTimes(junk.length);
    expect(send.mock.calls.map((c) => c[0].payload.data.source)).toEqual(
      junk.map((_, i) => `ext.junk${i}`),
    );
  });

  it("refuses an id outside the owner prefix", () => {
    const api = createKineticApi("ext");
    expect(() => api.registerProblemSource(source("other.src", [err("x")]).src)).toThrow(
      /must start with "ext\."/,
    );
    expect(listProblems()).toEqual([]);
  });

  it("unregister removes its problems", () => {
    const api = createKineticApi("ext");
    const a = source("ext.a", [err("a1")]);
    const off = api.registerProblemSource(a.src);
    const spy = vi.fn();
    offs.push(api.problems.subscribe(spy));
    off();
    expect(listProblems()).toEqual([]);
    expect(api.problems.counts()).toEqual({ errors: 0, warnings: 0 });
    expect(spy).toHaveBeenCalledOnce();
    // It stopped listening to the source too.
    expect(a.listeners.size).toBe(0);
    off(); // a second call does nothing
    expect(spy).toHaveBeenCalledOnce();
  });
});
