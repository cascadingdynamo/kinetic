/**
 * A project the app itself is asked to open while one is open (a second launch with a folder,
 * Task 20 review): main asks the page (`project:openRequested`), which opens it the way the user's
 * own Open does, so changes a disk error kept unsaved ask first and are never dropped unasked. An
 * open payload the page didn't ask for while changes are unsaved is logged (it would drop them).
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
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
let close: ReturnType<typeof vi.fn>;
let create: ReturnType<typeof vi.fn>;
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
  close = vi.fn(async () => {});
  create = vi.fn(async () => ({ ok: true }));
  vi.stubGlobal("window", {
    kinetic: {
      project: {
        open,
        close,
        create,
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

describe("the one leaving gate (review 48B I3): every path that changes the project", () => {
  const paths = {
    open: async (p: typeof import("../../src/ui/project.js")) =>
      void (await p.openProjectFolder("/q")),
    close: async (p: typeof import("../../src/ui/project.js")) => p.closeProject(),
    create: async (p: typeof import("../../src/ui/project.js")) =>
      void (await p.createProject({ name: "n", parent: "/", template: "blank" } as never)),
  };
  const calls = () => ({
    open: open.mock.calls.length,
    close: close.mock.calls.length,
    create: create.mock.calls.length,
  });

  for (const [name, go] of Object.entries(paths)) {
    it(`${name}: hold editor input until main answers, including a failed switch`, async () => {
      const p = await import("../../src/ui/project.js");
      push(payload());
      const states: boolean[] = [];
      const stop = p.subscribeProjectSwitch(() => states.push(p.isSwitchingProject()));
      const pending = Promise.withResolvers<never>();
      ({ open, close, create })[name as keyof ReturnType<typeof calls>].mockReturnValueOnce(
        pending.promise,
      );
      try {
        const change = go(p).catch(() => {});
        await vi.waitFor(() => expect(calls()[name as keyof ReturnType<typeof calls>]).toBe(1));
        expect(states).toEqual([true]);
        pending.reject(new Error("unavailable"));
        await change;
        expect(states).toEqual([true, false]);
      } finally {
        stop();
      }
    });

    it(`${name}: the leaving steps run, then the one question; Cancel changes nothing`, async () => {
      const p = await import("../../src/ui/project.js");
      const { confirmLoseUnsaved } = await import("../../src/ui/shell/unsaved-ending.js");
      vi.mocked(confirmLoseUnsaved).mockClear();
      push(payload());
      const order: string[] = [];
      const offStep = p.onProjectLeaving(async () => {
        order.push("step");
        expect(p.isSwitchingProject()).toBe(true);
        return true;
      });
      vi.mocked(confirmLoseUnsaved).mockImplementationOnce(async () => {
        order.push("question");
        expect(p.isSwitchingProject()).toBe(true);
        return false;
      });
      await go(p);
      expect(order).toEqual(["step", "question"]);
      expect(p.isSwitchingProject()).toBe(false);
      expect(confirmLoseUnsaved).toHaveBeenCalledWith("close");
      expect(calls()).toEqual({ open: 0, close: 0, create: 0 });
      // the user lets the changes go: the project changes
      await go(p);
      expect(calls()[name as keyof ReturnType<typeof calls>]).toBe(1);
      offStep();
    });
  }

  it.each(["reopened", "failed create", "superseded"])(
    "a late close clears only the session actually closed (%s, #283)",
    async (outcome) => {
      const p = await import("../../src/ui/project.js");
      const { useStore } = await import("../../src/ui/store.js");
      push(payload({ sessionId: 1 }));
      const pendingClose = Promise.withResolvers<number | null>();
      close.mockReturnValueOnce(pendingClose.promise);
      const leaving = p.closeProject();
      await vi.waitFor(() => expect(close).toHaveBeenCalled());
      if (outcome === "reopened") {
        await p.openProjectFolder("/p");
        push(payload({ sessionId: 2 }));
      } else if (outcome === "failed create") {
        create.mockResolvedValueOnce({ ok: false, reason: "taken" });
        await p.createProject({
          name: "n",
          parent: "/",
          templateId: "blank",
          width: 640,
          height: 480,
        });
      }
      pendingClose.resolve(outcome === "superseded" ? null : 1);
      await leaving;
      expect(useStore.getState().project?.sessionId).toBe(
        outcome === "reopened" ? 2 : outcome === "superseded" ? 1 : undefined,
      );
    },
  );

  it.each(["open", "close", "create"] as const)(
    "%s refused because saving hasn't finished says so in a toast (#283)",
    async (name) => {
      const p = await import("../../src/ui/project.js");
      const { useStore } = await import("../../src/ui/store.js");
      const { ProjectError } = await import("../../src/shared/project-error.js");
      push(payload({ sessionId: 1 }));
      const toast = vi.spyOn(useStore.getState(), "toast");
      const failure = { message: "Try again.", project: true, cause: "stillSaving" };
      try {
        if (name === "close") close.mockRejectedValueOnce(new ProjectError("Try again."));
        else if (name === "open") open.mockResolvedValueOnce({ ok: false, ...failure });
        await (name === "create"
          ? p.failOpenRequest(failure as never)
          : paths[name](p).catch(() => {}));
        expect(toast.mock.calls).toEqual([
          ["Project kept open: last changes still being saved", "bad"],
        ]);
        expect(useStore.getState().project?.sessionId).toBe(1);
      } finally {
        toast.mockRestore();
      }
    },
  );

  it("only ui/project.ts calls main to open, create or close a project, each behind leaveProject()", () => {
    const root = join(dirname(fileURLToPath(import.meta.url)), "../../src/ui");
    const files = readdirSync(root, { recursive: true, encoding: "utf8" }).filter((f) =>
      /\.tsx?$/.test(f),
    );
    const call = /kinetic\.project\.(open|create|close)\(/;
    const callers = files.filter((f) => call.test(readFileSync(join(root, f), "utf8")));
    expect(callers.map((f) => f.replaceAll("\\", "/"))).toEqual(["project.ts"]);
    const src = readFileSync(join(root, "project.ts"), "utf8");
    for (const fn of src.split(/\nexport (?:async )?function /).slice(1)) {
      const at = fn.search(call);
      if (at < 0) continue;
      const gate = fn.indexOf("leaveProject()");
      expect(gate, fn.slice(0, fn.indexOf("("))).toBeGreaterThanOrEqual(0);
      expect(gate).toBeLessThan(at);
    }
  });
});
