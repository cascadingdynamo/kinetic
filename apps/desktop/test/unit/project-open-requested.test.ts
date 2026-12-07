/**
 * A project the app itself is asked to open while one is open (a second launch with a folder,
 * Task 20 review): main asks the page (`project:openRequested`), which opens it the way the user's
 * own Open does, so changes a disk error kept unsaved ask first and are never dropped unasked. An
 * open payload the page didn't ask for while changes are unsaved is logged (it would drop them).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProjectPayload } from "../../src/shared/bridge.js";

let unsaved = 0;
let allow = true;
vi.mock("../../src/ui/history.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/ui/history.js")>()),
  unsavedCount: () => unsaved,
}));
vi.mock("../../src/ui/shell/unsaved-ending.js", () => ({
  confirmLoseUnsaved: vi.fn(async () => allow),
}));

const { connectProject } = await import("../../src/ui/project.js");

let requested: (dir: string) => void;
let push: (p: ProjectPayload) => void;
let open: ReturnType<typeof vi.fn>;
let sent: { type: string; payload: { level?: string; msg?: string } }[];
let off: () => void;

const payload = (over: Partial<ProjectPayload> = {}): ProjectPayload => ({
  dir: "/p",
  name: "p",
  load: { project: { settings: { fps: 30, durationFrames: 10 } }, componentCode: "", assets: [] },
  problems: [],
  changed: [],
  reason: "open",
  ...over,
});

beforeEach(() => {
  unsaved = 0;
  allow = true;
  sent = [];
  open = vi.fn(async () => ({ ok: true }));
  vi.stubGlobal("window", {
    kinetic: {
      project: {
        open,
        onError: () => () => {},
        onOutside: () => () => {},
        onPayload: (cb: (p: ProjectPayload) => void) => {
          push = cb;
          return () => {};
        },
        onOpenRequested: (cb: (dir: string) => void) => {
          requested = cb;
          return () => {};
        },
      },
      window: { setTitle: async () => {} },
      settings: { get: async () => ({ recent: [] }) },
      diagnostics: { send: (m: (typeof sent)[number]) => void sent.push(m) },
      output: { append: async () => {} },
    },
  });
  off = connectProject();
});
afterEach(() => {
  off();
  vi.unstubAllGlobals();
});

describe("an open main was asked for (second launch)", () => {
  it("the page opens it as its own Open does", async () => {
    requested("/q");
    await vi.waitFor(() => expect(open).toHaveBeenCalledWith("/q"));
  });

  it("with changes unsaved it asks first; Cancel keeps the project open", async () => {
    unsaved = 1;
    allow = false;
    const { confirmLoseUnsaved } = await import("../../src/ui/shell/unsaved-ending.js");
    requested("/q");
    await vi.waitFor(() => expect(confirmLoseUnsaved).toHaveBeenCalledWith("close"));
    expect(open).not.toHaveBeenCalled();
  });

  it("an open payload the page didn't ask for, while changes are unsaved, is logged", () => {
    unsaved = 2;
    push(payload());
    expect(
      sent.filter((m) => m.type === "log").map((m) => [m.payload.level, m.payload.msg]),
    ).toEqual([["warn", "An open the page didn't ask for dropped unsaved project changes"]]);
  });

  it("one it asked for is not", async () => {
    unsaved = 1;
    let answer: (v: unknown) => void = () => {};
    open.mockImplementation(
      () =>
        new Promise((r) => {
          answer = r;
        }),
    );
    requested("/q");
    await vi.waitFor(() => expect(open).toHaveBeenCalled());
    push(payload({ dir: "/q" }));
    answer({ ok: true });
    expect(sent.filter((m) => m.type === "log")).toEqual([]);
  });
});

describe("leaving steps (the Code Editor's typing, plan Task 48)", () => {
  it("run before another project opens; one that answers false keeps this one", async () => {
    const { onProjectLeaving } = await import("../../src/ui/project.js");
    push(payload());
    const step = vi.fn(async () => false);
    const offStep = onProjectLeaving(step);
    requested("/q");
    await vi.waitFor(() => expect(step).toHaveBeenCalled());
    expect(open).not.toHaveBeenCalled();
    offStep();
    requested("/q");
    await vi.waitFor(() => expect(open).toHaveBeenCalledWith("/q"));
    expect(step).toHaveBeenCalledTimes(1);
  });
});
