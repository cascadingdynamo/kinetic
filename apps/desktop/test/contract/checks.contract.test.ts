/** Contract: api.checks.counts, api.checks.subscribe and api.registerCheckSource. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { checkCounts, listChecks } from "../../src/ui/checks/registry.js";
import { createKineticApi } from "../../src/ui/extension-api/host.js";
import type { ApiCheck, ApiCheckSource, Unregister } from "../../src/ui/extension-api/index.js";
import { useStore } from "../../src/ui/store.js";

const offs: Unregister[] = [];
afterEach(() => {
  for (const off of offs.splice(0)) off();
  vi.unstubAllGlobals();
  useStore.setState({ project: null, checksSettled: false });
});

/** Shows `doc` as the open project's document (the registry reads its muted checks), its first
    full check pass in (`settled`) unless told otherwise. */
function openDoc(doc: Record<string, unknown>, settled = true): void {
  useStore.setState({
    project: { dir: "/p", name: "p", load: { project: doc } as never, fps: 30, length: 30 },
    checksSettled: settled,
  });
}

/** A source whose checks the test can change; `set` reports the change. `titles` names its
    checks by code (`titleOf`). */
function source(id: string, checks: ApiCheck[] = [], titles?: Record<string, string>) {
  let list: readonly ApiCheck[] = checks;
  const listeners = new Set<() => void>();
  const src: ApiCheckSource = {
    id,
    get: () => list,
    subscribe(l) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    ...(titles ? { titleOf: (code: string) => titles[code] } : {}),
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
      // a clip is an id; a kind one of project, code, design
      [{ severity: "warning", message: "x", clip: 3 }],
      [{ severity: "warning", message: "x", kind: "looks" }],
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

describe("clips, kinds and muted checks (#15, since 0.7.0)", () => {
  const onClip = (severity: ApiCheck["severity"], code: string, clip: string): ApiCheck => ({
    severity,
    message: `${code} on ${clip}`,
    code,
    clip,
  });
  const TITLES = { offscreen: "Off the frame", "acme.contrast": "Low contrast" };
  const MUTED = {
    checks: {
      muted: [
        // an extension's check is named <source id>/<code>
        { check: "ext.a/acme.contrast", clip: "c1", reason: "dark on purpose" },
        { check: "ext.a/acme.broken", clip: "c1", reason: "errors never mute" },
      ],
    },
  };

  it("keeps a check's clip and kind", () => {
    const api = createKineticApi("ext");
    offs.push(
      api.registerCheckSource(
        source("ext.a", [{ severity: "warning", message: "m", clip: "c1", kind: "design" }]).src,
      ),
    );
    expect(listChecks()).toEqual([
      { severity: "warning", message: "m", clip: "c1", kind: "design", sourceId: "ext.a" },
    ]);
  });

  it("a muted warning or suggestion is listed with its reason and left out of the counts; an error is never muted", () => {
    openDoc(MUTED);
    const api = createKineticApi("ext");
    offs.push(
      api.registerCheckSource(
        source("ext.a", [
          onClip("warning", "acme.contrast", "c1"),
          onClip("warning", "acme.contrast", "c2"),
          onClip("error", "acme.broken", "c1"),
        ]).src,
      ),
    );
    expect(listChecks().map((c) => [c.clip, c.muted])).toEqual([
      ["c1", "dark on purpose"],
      ["c2", undefined],
      ["c1", undefined],
      // the error's entry mutes nothing: it is listed as an idle muted entry, never counted
      ["c1", "errors never mute"],
    ]);
    expect(api.checks.counts()).toEqual({ errors: 1, warnings: 1, suggestions: 0 });
  });

  it("muting or unmuting in the document updates the list and the counts and tells subscribers", () => {
    openDoc({});
    const api = createKineticApi("ext");
    offs.push(
      api.registerCheckSource(source("ext.a", [onClip("suggestion", "acme.contrast", "c1")]).src),
    );
    expect(api.checks.counts()).toEqual({ errors: 0, warnings: 0, suggestions: 1 });
    const spy = vi.fn();
    offs.push(api.checks.subscribe(spy));
    openDoc(MUTED);
    expect(spy).toHaveBeenCalled();
    expect(api.checks.counts()).toEqual({ errors: 0, warnings: 0, suggestions: 0 });
    expect(listChecks()[0]?.muted).toBe("dark on purpose");
    const calls = spy.mock.calls.length;
    // a change elsewhere in the document (not its muted checks) is not a change of the checks
    openDoc({ ...MUTED, settings: { fps: 24 } });
    expect(spy).toHaveBeenCalledTimes(calls);
    openDoc({});
    expect(spy.mock.calls.length).toBeGreaterThan(calls);
    expect(api.checks.counts()).toEqual({ errors: 0, warnings: 0, suggestions: 1 });
  });

  it("an extension's check and Kinetic's own with the same code are muted apart (fix round 1)", () => {
    openDoc({ checks: { muted: [{ check: "offscreen", clip: "c1", reason: "flies in" }] } });
    offs.push(
      createKineticApi("checks").registerCheckSource(
        source("checks.test", [onClip("warning", "offscreen", "c1")], TITLES).src,
      ),
    );
    offs.push(
      createKineticApi("ext").registerCheckSource(
        source("ext.zones", [onClip("warning", "offscreen", "c1")], TITLES).src,
      ),
    );
    expect(listChecks().map((c) => [c.sourceId, c.muted, c.mute, c.unmute])).toEqual([
      ["checks.test", "flies in", undefined, [{ check: "offscreen", clip: "c1" }]],
      ["ext.zones", undefined, { check: "ext.zones/offscreen", clip: "c1" }, undefined],
    ]);
  });

  it("a suggestion about a component file is muted for that file", () => {
    openDoc({
      checks: {
        mutedFiles: [
          { check: "literal-in-draw", file: "components/Title.ts", reason: "the brand red" },
        ],
      },
    });
    const hintAbout = (file: string): ApiCheck => ({
      severity: "suggestion",
      message: `in ${file}`,
      code: "literal-in-draw",
      file,
    });
    offs.push(
      createKineticApi("checks").registerCheckSource(
        source("checks.test", [hintAbout("components/Title.ts"), hintAbout("components/Card.ts")], {
          "literal-in-draw": "Fixed value in draw",
        }).src,
      ),
    );
    expect(listChecks().map((c) => [c.file, c.muted, c.mute])).toEqual([
      ["components/Title.ts", "the brand red", undefined],
      ["components/Card.ts", undefined, { check: "literal-in-draw", file: "components/Card.ts" }],
    ]);
    expect(checkCounts().suggestions).toBe(1);
  });

  it("the warning about a clip that is gone unmutes that clip's entries; it can't be muted", () => {
    openDoc({
      checks: {
        muted: [
          { check: "offscreen", clip: "c9", reason: "a" },
          { check: "tiny-text", clip: "c9", reason: "b" },
        ],
      },
    });
    offs.push(
      createKineticApi("checks").registerCheckSource(
        source("checks.test", [onClip("warning", "muted-clip-gone", "c9")]).src,
      ),
    );
    const [gone, ...rest] = listChecks();
    expect(gone?.mute).toBe(undefined);
    expect(gone?.unmute).toEqual([
      { check: "offscreen", clip: "c9" },
      { check: "tiny-text", clip: "c9" },
    ]);
    // its entries are not listed again as idle ones
    expect(rest).toEqual([]);
    expect(checkCounts().warnings).toBe(1);
  });

  it("an entry no check reports now is listed muted (idle), with its Unmute, and not counted", () => {
    openDoc({ checks: { muted: [{ check: "offscreen", clip: "c1", reason: "flies in" }] } });
    offs.push(createKineticApi("checks").registerCheckSource(source("checks.test", []).src));
    expect(listChecks()).toEqual([
      expect.objectContaining({
        sourceId: "checks.muted",
        idle: true,
        clip: "c1",
        code: "offscreen",
        muted: "flies in",
        unmute: [{ check: "offscreen", clip: "c1" }],
      }),
    ]);
    expect(checkCounts()).toEqual({ errors: 0, warnings: 0, suggestions: 0 });
  });
  it("names each check by its source's title; Mute is offered only for a titled check (release prep N2)", () => {
    openDoc({ checks: { muted: [{ check: "ext.a/acme.contrast", clip: "c1", reason: "dark" }] } });
    const api = createKineticApi("ext");
    offs.push(
      api.registerCheckSource(
        source(
          "ext.a",
          [
            onClip("warning", "acme.contrast", "c1"),
            onClip("warning", "acme.contrast", "c2"),
            onClip("warning", "acme.untitled", "c2"),
          ],
          TITLES,
        ).src,
      ),
    );
    expect(listChecks().map((c) => [c.clip, c.code, c.title, c.mute])).toEqual([
      ["c1", "acme.contrast", "Low contrast", undefined],
      ["c2", "acme.contrast", "Low contrast", { check: "ext.a/acme.contrast", clip: "c2" }],
      // no title: nothing to name the check by, so no Mute
      ["c2", "acme.untitled", undefined, undefined],
    ]);
  });

  it("a title that isn't text, or a titleOf that throws, names nothing", () => {
    openDoc({});
    const api = createKineticApi("ext");
    const base = source("ext.a", [onClip("warning", "x", "c1")]).src;
    offs.push(api.registerCheckSource({ ...base, titleOf: () => 7 as unknown as string }));
    const thrower = source("ext.b", [onClip("warning", "x", "c1")]).src;
    offs.push(
      api.registerCheckSource({
        ...thrower,
        titleOf: () => {
          throw new Error("boom");
        },
      }),
    );
    expect(listChecks().map((c) => [c.title, c.mute])).toEqual([
      [undefined, undefined],
      [undefined, undefined],
    ]);
  });

  it("an idle entry is named by its source's title: Kinetic's own by code, an extension's by <source>/<code>", () => {
    openDoc({
      checks: {
        muted: [
          { check: "offscreen", clip: "c1", reason: "a" },
          { check: "ext.zones/acme.contrast", clip: "c2", reason: "b" },
          { check: "ext.gone/acme.contrast", clip: "c3", reason: "c" },
        ],
      },
    });
    offs.push(
      createKineticApi("checks").registerCheckSource(source("checks.test", [], TITLES).src),
    );
    offs.push(createKineticApi("ext").registerCheckSource(source("ext.zones", [], TITLES).src));
    expect(listChecks().map((c) => [c.idle, c.clip, c.title])).toEqual([
      [true, "c1", "Off the frame"],
      [true, "c2", "Low contrast"],
      // its source isn't registered: no name to give
      [true, "c3", undefined],
    ]);
  });

  it("an idle entry has no severity of its own to show and no kind for a clip; a file's is code", () => {
    openDoc({
      checks: {
        muted: [{ check: "offscreen", clip: "c1", reason: "a" }],
        mutedFiles: [{ check: "literal-in-draw", file: "components/T.ts", reason: "b" }],
      },
    });
    offs.push(createKineticApi("checks").registerCheckSource(source("checks.test", []).src));
    const [clip, file] = listChecks();
    expect(clip?.kind).toBe(undefined);
    expect(file?.kind).toBe("code");
    // the same placeholder severity for both, never a guess from the check
    expect(clip?.severity).toBe(file?.severity);
  });

  it("no entry is idle until the project's first full check pass is in (release prep N4)", () => {
    openDoc({ checks: { muted: [{ check: "offscreen", clip: "c1", reason: "flies in" }] } }, false);
    offs.push(createKineticApi("checks").registerCheckSource(source("checks.test", []).src));
    expect(listChecks()).toEqual([]);
    const spy = vi.fn();
    offs.push(createKineticApi("ext").checks.subscribe(spy));
    useStore.setState({ checksSettled: true });
    expect(spy).toHaveBeenCalled();
    expect(listChecks().map((c) => [c.idle, c.clip])).toEqual([[true, "c1"]]);
  });
});
