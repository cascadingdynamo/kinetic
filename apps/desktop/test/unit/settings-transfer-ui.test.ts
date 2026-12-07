/**
 * The Export Settings… and Import Settings… commands, page side (`ui/settings/transfer.ts`, plan
 * Task 11): the toasts, the Undo action (its own `restore`, not Ctrl+Z) and the Output lines.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ImportResult } from "../../src/shared/settings-transfer.js";
import { nextSaid, type Said } from "../../src/ui/settings/SettingsView.js";

type Transfer = typeof import("../../src/ui/settings/transfer.js");
type Store = typeof import("../../src/ui/store.js");
type Log = typeof import("../../src/ui/output/log.js");

let transfer: Transfer;
let store: Store;
let log: Log;
const diag = vi.fn();
// the question is the kit's (a real window asks it: app-settings integration test)
const ask = vi.fn(async (_options: unknown) => true);

vi.mock("../../src/ui/look/kit/confirm.js", async (original) => ({
  ...(await original<typeof import("../../src/ui/look/kit/confirm.js")>()),
  confirm: (o: unknown) => ask(o),
}));
/** What waits for a restart, by id (the registry's own needs main's start values). */
let waiting: string[] = [];
/** The window each ask of main to write was made in (`askMainToWrite`), with what for. */
const askedFrom: [string, string | undefined][] = [];
/** This test's fresh window scope (the one the modules under test use). */
let scope: typeof import("../../src/ui/window-scope.js") | undefined;
vi.mock("../../src/ui/settings/registry.js", async (original) => {
  const real = await original<typeof import("../../src/ui/settings/registry.js")>();
  return {
    ...real,
    restartPending: () => real.listSettings().filter((d) => waiting.includes(d.id)),
    askMainToWrite: ((ids, by, run) => {
      askedFrom.push([by, scope?.runningInWindow()]);
      return real.askMainToWrite(ids, by, run);
    }) as typeof real.askMainToWrite,
  };
});
/** The box the question's mock answers with (the kit's own order runs: action, follow-up, then
    what to say once it has closed). */
let ticked = false;
const bridge = {
  exportTo: vi.fn(),
  importPlan: vi.fn(),
  importApply: vi.fn(),
  importDrop: vi.fn(),
  restore: vi.fn(),
};

beforeEach(async () => {
  for (const f of Object.values(bridge)) f.mockReset();
  askedFrom.length = 0;
  bridge.importDrop.mockResolvedValue(undefined);
  diag.mockReset();
  ask.mockReset();
  // the action is chosen: the question runs it (with the box unticked)
  ticked = false;
  waiting = [];
  ask.mockImplementation(async (o) => {
    const { settledAnswer } = await import("../../src/ui/look/kit/confirm.js");
    const says = await settledAnswer(o as Parameters<typeof settledAnswer>[0], ticked);
    for (const say of says) say();
    return true;
  });
  vi.stubGlobal("window", {
    kinetic: {
      settings: bridge,
      output: { append: vi.fn(async () => {}) },
      diagnostics: { send: diag },
    },
  });
  vi.resetModules();
  transfer = await import("../../src/ui/settings/transfer.js");
  scope = await import("../../src/ui/window-scope.js");
  store = await import("../../src/ui/store.js");
  log = await import("../../src/ui/output/log.js");
});
afterEach(() => vi.unstubAllGlobals());

/** The chosen file's plan and the import's answer: everything applied or kept would change. */
const give = (r: ImportResult) => {
  bridge.importPlan.mockResolvedValue({
    token: "t",
    changes: [...r.applied, ...r.kept],
    lost: [],
    total: r.applied.length + r.kept.length + r.skipped.length,
    skipped: r.skipped.length,
  });
  bridge.importApply.mockResolvedValue(r);
};
const toasts = () => store.useStore.getState().toasts;
const lines = () => log.listOutput().map((e) => `${e.level} ${e.source}: ${e.text}`);
const result = (r: Partial<ImportResult>): ImportResult => ({
  applied: [],
  kept: [],
  skipped: [],
  previous: [],
  ...r,
});

describe("Export Settings…", () => {
  it("written: an ok toast", async () => {
    bridge.exportTo.mockResolvedValue({ path: "/x/kinetic-settings.json" });
    await transfer.exportSettingsToFile();
    expect(toasts().map((t) => [t.text, t.tone])).toEqual([["Settings exported", "ok"]]);
  });

  it("cancelled: nothing at all", async () => {
    bridge.exportTo.mockResolvedValue({ cancelled: true });
    await transfer.exportSettingsToFile();
    expect(toasts()).toEqual([]);
  });

  it("refused: one error toast, what then fix", async () => {
    bridge.exportTo.mockResolvedValue({ problem: { key: "settings.export.failed" } });
    await transfer.exportSettingsToFile();
    expect(toasts().map((t) => [t.text, t.tone])).toEqual([
      ["Couldn't export settings. Choose a folder you can write to, then try again.", "bad"],
    ]);
  });
});

describe("a bridge call that throws (a lost IPC channel)", () => {
  it("Export: its own error, said where the dialog says things, never an internal error", async () => {
    bridge.exportTo.mockRejectedValue(new Error("channel closed"));
    await transfer.exportSettingsToFile();
    // the cause reaches the diagnostics log
    expect(diag).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "log",
        payload: expect.objectContaining({
          level: "warn",
          data: { error: "Error: channel closed" },
        }),
      }),
    );
    expect(toasts().map((t) => [t.text, t.tone])).toEqual([
      ["Couldn't export settings. Choose a folder you can write to, then try again.", "bad"],
    ]);
  });
  it("Import: its own error", async () => {
    bridge.importPlan.mockRejectedValue(new Error("channel closed"));
    await transfer.importSettingsFromFile();
    expect(toasts().map((t) => t.tone)).toEqual(["bad"]);
    expect(toasts()[0]?.text).toMatch(
      /^Couldn't save the imported settings, so nothing changed\. /,
    );
  });
});

describe("Import Settings…", () => {
  const previous = [{ id: "kinetic.appearance.uiScale", had: false }];

  it("all applied: 'Settings imported' (no period) with Undo, which restores", async () => {
    give(result({ applied: ["kinetic.appearance.uiScale"], previous }));
    bridge.restore.mockResolvedValue({ left: [] });
    await transfer.importSettingsFromFile();
    const [toast] = toasts();
    expect(toast?.text).toBe("Settings imported");
    expect(toast?.tone).toBe("ok");
    expect(toast?.actions?.map((a) => a.label)).toEqual(["Undo"]);
    toast?.actions?.[0]?.run();
    await vi.waitFor(() => expect(bridge.restore).toHaveBeenCalledWith(previous));
    await vi.waitFor(() => expect(toasts().map((t) => t.text)).toContain("Import undone"));
    expect(lines()).toEqual([]);
  });

  it("applied but not saved (settings in memory only): a warning that says so, with Undo", async () => {
    give(result({ applied: ["kinetic.appearance.uiScale"], previous, notSaved: true }));
    await transfer.importSettingsFromFile();
    const [toast] = toasts();
    expect(toast?.text).toBe("Settings imported; they revert on restart");
    expect(toast?.tone).toBe("warn");
    expect(toast?.actions?.map((a) => a.label)).toEqual(["Undo"]);
  });

  it("some skipped and kept: each on its own Output line; the toast says where", async () => {
    give(
      result({
        applied: ["kinetic.appearance.uiScale"],
        kept: ["acme.a.b"],
        skipped: [{ id: "kinetic.editing.editorCommand", reason: "set on each computer" }],
        previous,
      }),
    );
    await transfer.importSettingsFromFile();
    expect(toasts().map((t) => t.text)).toEqual(["Settings imported; 1 skipped, see Output"]);
    expect(lines()).toEqual([
      "info Settings: Settings import kept acme.a.b for an extension that isn't installed",
      "warn Settings: Settings import skipped kinetic.editing.editorCommand: set on each computer",
    ]);
  });

  it("nothing usable: a warning without Undo, reasons in Output", async () => {
    give(result({ skipped: [{ id: "kinetic.x.y", reason: "not a setting in this version" }] }));
    await transfer.importSettingsFromFile();
    expect(toasts().map((t) => [t.text, t.tone, t.actions])).toEqual([
      ["No settings imported; see Output", "warn", undefined],
    ]);
    expect(lines()).toHaveLength(1);
  });

  it("an empty file: the same warning, and Output says the file held none", async () => {
    give(result({}));
    await transfer.importSettingsFromFile();
    expect(toasts().map((t) => t.text)).toEqual(["No settings imported; see Output"]);
    expect(lines()).toEqual(["warn Settings: Settings import: the file holds no settings"]);
  });

  it("a refused file: one error toast", async () => {
    bridge.importPlan.mockResolvedValue({ problem: { key: "settings.import.notSettings" } });
    await transfer.importSettingsFromFile();
    expect(toasts().map((t) => [t.text, t.tone])).toEqual([
      [
        "That file isn't a Kinetic settings file. Choose a file made by exporting settings from Kinetic.",
        "bad",
      ],
    ]);
  });

  it("cancelled: nothing", async () => {
    bridge.importPlan.mockResolvedValue({ cancelled: true });
    await transfer.importSettingsFromFile();
    expect(toasts()).toEqual([]);
  });

  it("Undo that fails: an error toast; the imported values stay", async () => {
    give(result({ applied: ["a.b.c"], previous }));
    bridge.restore.mockRejectedValue(new Error("disk full"));
    await transfer.importSettingsFromFile();
    toasts()[0]?.actions?.[0]?.run();
    await vi.waitFor(() =>
      expect(toasts().map((t) => t.text)).toContain(
        "Couldn't undo the import. Check that the disk has space and isn't read-only.",
      ),
    );
  });
});

describe("Output lines (Task 11 review I1, M4)", () => {
  it("kept ids: an installed extension's setting gets no line; a bare key says where it came from", async () => {
    const rt = await import("../../src/ui/settings/registry.js");
    const { defineSetting } = await import("../../src/shared/settings/define.js");
    rt.registerSetting(
      defineSetting({
        id: "acme.view.zoom",
        section: "acme",
        scope: "user",
        kind: { type: "boolean" },
        default: false,
        title: "acme.view.zoom.title",
        since: "1.0.0",
      }),
    );
    give(
      result({
        kept: ["acme.view.zoom", "other.a.b", "futureThing"],
        previous: [{ id: "acme.view.zoom", had: false }],
      }),
    );
    await transfer.importSettingsFromFile();
    expect(lines()).toEqual([
      "info Settings: Settings import kept other.a.b for an extension that isn't installed",
      "info Settings: Settings import kept futureThing from an older Kinetic",
    ]);
    expect(toasts().map((t) => t.text)).toEqual(["Settings imported"]);
  });

  it("at most 20 lines per import, then one line for the rest", async () => {
    const skipped = Array.from({ length: 1000 }, (_, i) => ({
      id: `x${i}`,
      reason: "not a setting id",
    }));
    give(result({ skipped }));
    await transfer.importSettingsFromFile();
    const out = lines();
    expect(out).toHaveLength(21);
    expect(out[19]).toBe("warn Settings: Settings import skipped x19: not a setting id");
    expect(out[20]).toBe("warn Settings: Settings import: …and 980 more");
  });

  it("ids are printed safely: control characters escaped, long ids cut at 80 characters", async () => {
    const long = `acme.a.${"b".repeat(200)}`;
    give(
      result({
        skipped: [
          { id: "a\nwarn Fake: forged line\u0007", reason: "not a setting id" },
          { id: long, reason: "the id is too long" },
        ],
      }),
    );
    await transfer.importSettingsFromFile();
    const out = log.listOutput().map((e) => e.text);
    expect(out[0]).toBe(
      "Settings import skipped a\\nwarn Fake: forged line\\u0007: not a setting id",
    );
    expect(out[0]).not.toContain("\n");
    expect(out[1]).toBe(`Settings import skipped ${long.slice(0, 80)}…: the id is too long`);
  });

  it("Undo that left settings changed since: its own toast, and each one in Output", async () => {
    give(
      result({
        applied: ["kinetic.appearance.uiScale"],
        previous: [{ id: "kinetic.appearance.uiScale", had: false }],
      }),
    );
    bridge.restore.mockResolvedValue({ left: ["kinetic.appearance.uiScale"] });
    await transfer.importSettingsFromFile();
    toasts()[0]?.actions?.[0]?.run();
    await vi.waitFor(() =>
      expect(toasts().map((t) => t.text)).toContain(
        "Import undone, except 1 setting you changed since",
      ),
    );
    expect(lines()).toEqual([
      "info Settings: Settings import undo kept kinetic.appearance.uiScale: changed since the import",
    ]);
  });
});

describe("the commands", () => {
  it("Export Settings… and Import Settings… (palette, Settings group) run the two calls", async () => {
    const { registerDefaultCommands } = await import("../../src/ui/commands/defaults.js");
    const registry = await import("../../src/ui/commands/registry.js");
    bridge.exportTo.mockResolvedValue({ cancelled: true });
    bridge.importPlan.mockResolvedValue({ cancelled: true });
    const off = registerDefaultCommands();
    try {
      const mine = registry
        .availableCommands()
        .filter((c) => c.id.startsWith("app.settings."))
        .map((c) => [c.id, c.title, c.category, c.shortcut]);
      expect(mine).toEqual([
        ["app.settings.export", "Export Settings…", "Settings", undefined],
        ["app.settings.import", "Import Settings…", "Settings", undefined],
      ]);
      await registry.runCommand("app.settings.export");
      await registry.runCommand("app.settings.import");
      expect(bridge.exportTo).toHaveBeenCalledTimes(1);
      expect(bridge.importPlan).toHaveBeenCalledTimes(1);
    } finally {
      off();
    }
  });
});

/** Runs `fn` as an action of Settings' window, through this test's fresh modules. */
async function inSettings<T>(fn: () => T): Promise<Awaited<T>> {
  const { inSettings: run } = await import("../../src/ui/settings/window-key.js");
  return await run(fn);
}

describe("run from the open Settings dialog", () => {
  type Feedback = import("../../src/ui/settings/feedback.js").Feedback;
  const previous = [{ id: "kinetic.appearance.uiScale", had: false }];

  /** Routes the messages as the open dialog does; returns what it was told. */
  async function listen(): Promise<{ got: Feedback[]; off: () => void }> {
    const feedback = await import("../../src/ui/settings/feedback.js");
    const got: Feedback[] = [];
    return { got, off: feedback.routeFeedback((f) => got.push(f), "settings") };
  }

  it("an import says so in the footer with Undo, whose result lands there too; no toast", async () => {
    const { got, off } = await listen();
    give(result({ applied: ["kinetic.appearance.uiScale"], previous }));
    bridge.restore.mockResolvedValue({ left: [] });
    try {
      await inSettings(() => transfer.importSettingsFromFile());
      const done = got[0];
      expect(done).toMatchObject({ kind: "done", tone: "info", text: "Settings imported" });
      if (done?.kind === "done") await inSettings(() => done.undo?.run());
      expect(bridge.restore).toHaveBeenCalledWith(previous);
      expect(got[1]).toMatchObject({ kind: "done", text: "Import undone" });
    } finally {
      off();
    }
    expect(toasts()).toEqual([]);
  });

  it("an import run in Settings is recorded as Settings' (re-review minor 2)", async () => {
    const { off } = await listen();
    give(result({ applied: ["kinetic.appearance.uiScale"], previous }));
    try {
      await inSettings(() => transfer.importSettingsFromFile());
      expect(askedFrom).toEqual([["import", "settings"]]);
    } finally {
      off();
    }
  });

  it("an import's undo that fails keeps its entry: Ctrl+Z tries it again (re-review minor 3)", async () => {
    const { off } = await listen();
    const u = await import("../../src/ui/settings/undo.js");
    const fb = await import("../../src/ui/settings/feedback.js");
    give(result({ applied: ["kinetic.appearance.uiScale"], previous }));
    try {
      await inSettings(() => transfer.importSettingsFromFile());
      bridge.restore.mockRejectedValueOnce(new Error("disk full"));
      await inSettings(() => fb.undoSettings());
      expect(u.canUndoSetting()).toBe(true);
      bridge.restore.mockResolvedValue({ left: [] });
      await inSettings(() => fb.undoSettings());
      expect(bridge.restore).toHaveBeenCalledTimes(2);
      expect(u.canUndoSetting()).toBe(false);
    } finally {
      u.clearSettingsUndo();
      off();
    }
  });

  it("an export and a refused file: the footer, in two sentences for the problem", async () => {
    const { got, off } = await listen();
    try {
      bridge.exportTo.mockResolvedValue({ path: "/x/kinetic-settings.json" });
      await inSettings(() => transfer.exportSettingsToFile());
      bridge.importPlan.mockResolvedValue({ problem: { key: "settings.import.notSettings" } });
      await inSettings(() => transfer.importSettingsFromFile());
    } finally {
      off();
    }
    expect(got[0]).toEqual({ kind: "done", tone: "info", text: "Settings exported" });
    expect(got[1]?.kind).toBe("failed");
    expect(toasts()).toEqual([]);
  });

  it("a cancelled file chooser says nothing and changes nothing", async () => {
    const { got, off } = await listen();
    try {
      bridge.exportTo.mockResolvedValue({ cancelled: true });
      bridge.importPlan.mockResolvedValue({ cancelled: true });
      await inSettings(() => transfer.exportSettingsToFile());
      await inSettings(() => transfer.importSettingsFromFile());
    } finally {
      off();
    }
    expect(got).toEqual([]);
    expect(toasts()).toEqual([]);
    expect(bridge.restore).not.toHaveBeenCalled();
  });
});

describe("the question before an import", () => {
  const plan = (o: Record<string, unknown>) =>
    bridge.importPlan.mockResolvedValue({
      token: "t",
      changes: ["kinetic.appearance.uiScale"],
      lost: [],
      total: 1,
      skipped: 0,
      ...o,
    });
  it("a value the user set would be replaced: it asks first; Cancel changes nothing", async () => {
    plan({ lost: ["kinetic.appearance.uiScale"] });
    ask.mockResolvedValue(false);
    await transfer.importSettingsFromFile();
    expect(ask).toHaveBeenCalledOnce();
    expect(bridge.importApply).not.toHaveBeenCalled();
    // main forgets the file it kept
    expect(bridge.importDrop).toHaveBeenCalledWith("t");
    expect(toasts()).toEqual([]);
  });
  it("a plan gone stale (a setting changed meanwhile) asks again, then applies the new plan", async () => {
    plan({});
    bridge.importApply
      .mockResolvedValueOnce({
        stale: {
          token: "t2",
          changes: ["kinetic.appearance.uiScale"],
          lost: ["kinetic.appearance.uiScale"],
          total: 1,
          skipped: 0,
        },
      })
      .mockResolvedValueOnce(
        result({
          applied: ["kinetic.appearance.uiScale"],
          previous: [{ id: "kinetic.appearance.uiScale", had: true, value: 1.25 }],
        }),
      );
    await transfer.importSettingsFromFile();
    expect(ask).toHaveBeenCalledOnce();
    expect(bridge.importApply.mock.calls.map((c) => c[0])).toEqual(["t", "t2"]);
    expect(toasts().map((t) => t.text)).toEqual(["Settings imported"]);
  });
  it("the action applies the planned file", async () => {
    plan({ lost: ["kinetic.appearance.uiScale"] });
    bridge.importApply.mockResolvedValue(
      result({
        applied: ["kinetic.appearance.uiScale"],
        previous: [{ id: "kinetic.appearance.uiScale", had: false }],
      }),
    );
    await transfer.importSettingsFromFile();
    expect(bridge.importApply).toHaveBeenCalledWith("t");
    expect(toasts().map((t) => t.text)).toEqual(["Settings imported"]);
  });
  it("changes that replace nothing the user set: no question", async () => {
    plan({});
    bridge.importApply.mockResolvedValue(
      result({
        applied: ["kinetic.appearance.uiScale"],
        previous: [{ id: "kinetic.appearance.uiScale", had: false }],
      }),
    );
    await transfer.importSettingsFromFile();
    expect(ask).not.toHaveBeenCalled();
    expect(bridge.importApply).toHaveBeenCalledOnce();
  });
  it("nothing to import and a failed apply both drop the kept file", async () => {
    plan({ changes: [], lost: [] });
    await transfer.importSettingsFromFile();
    expect(bridge.importDrop).toHaveBeenCalledWith("t");
    bridge.importDrop.mockClear();
    plan({});
    bridge.importApply.mockRejectedValue(new Error("channel closed"));
    await transfer.importSettingsFromFile();
    expect(bridge.importDrop).toHaveBeenCalledWith("t");
    bridge.importDrop.mockClear();
    plan({});
    bridge.importApply.mockResolvedValue(
      result({
        applied: ["kinetic.appearance.uiScale"],
        previous: [{ id: "kinetic.appearance.uiScale", had: false }],
      }),
    );
    await transfer.importSettingsFromFile();
    expect(bridge.importDrop).not.toHaveBeenCalled();
  });
  it("asking about a change to a setting that applies after a restart offers Restart Kinetic Afterwards", async () => {
    const LANGUAGE = "kinetic.appearance.language";
    plan({ changes: [LANGUAGE, "kinetic.appearance.uiScale"], lost: [LANGUAGE] });
    bridge.importApply.mockResolvedValue(
      result({ applied: [LANGUAGE], previous: [{ id: LANGUAGE, had: true, value: "en" }] }),
    );
    await transfer.importSettingsFromFile();
    const asked = ask.mock.calls[0]?.[0] as Record<string, unknown> & {
      afterwards?: { label: string };
    };
    expect(asked.afterwards?.label).toBe("Restart Kinetic Afterwards");
    // the import runs inside the question (busy), so the restart can follow it there
    expect(asked.busy).toBe("Importing…");
    expect(bridge.importApply).toHaveBeenCalledWith("t");
    expect(toasts().map((t) => t.text)).toEqual(["Settings imported"]);
  });
  it("a change to live settings only: no box", async () => {
    plan({ lost: ["kinetic.appearance.uiScale"] });
    bridge.importApply.mockResolvedValue(
      result({
        applied: ["kinetic.appearance.uiScale"],
        previous: [{ id: "kinetic.appearance.uiScale", had: false }],
      }),
    );
    await transfer.importSettingsFromFile();
    expect(ask).toHaveBeenCalledOnce();
    expect(ask.mock.calls[0]?.[0]).toMatchObject({ afterwards: undefined });
  });
  it("every value already matches: one plain message, no question, no write, no Undo", async () => {
    plan({ changes: [], lost: [] });
    await transfer.importSettingsFromFile();
    expect(ask).not.toHaveBeenCalled();
    expect(bridge.importApply).not.toHaveBeenCalled();
    expect(toasts().map((t) => [t.text, t.actions?.length ?? 0])).toEqual([
      ["Nothing to import: your settings already match the file", 0],
    ]);
  });
});

describe("Restart Kinetic Afterwards that fails after an import", () => {
  it("the footer says the restart failed, and the import's Undo still works", async () => {
    const LANGUAGE = "kinetic.appearance.language";
    const fb = await import("../../src/ui/settings/feedback.js");
    let said: Said | null = null;
    const stop = fb.routeFeedback((f) => {
      said = nextSaid(said, f);
    }, "settings");
    bridge.importPlan.mockResolvedValue({
      token: "t",
      changes: [LANGUAGE],
      lost: [LANGUAGE],
      total: 1,
      skipped: 0,
    });
    // applied, but in memory only: main's restart can't save it, so the restart fails
    bridge.importApply.mockImplementation(async () => {
      waiting = [LANGUAGE];
      return result({
        applied: [LANGUAGE],
        previous: [{ id: LANGUAGE, had: true, value: "en" }],
        notSaved: true,
      });
    });
    bridge.restore.mockResolvedValue({ left: [] });
    (window as unknown as { kinetic: Record<string, unknown> }).kinetic.app = {
      restart: vi.fn(async () => {
        throw new Error("Couldn't save settings.json");
      }),
    };
    ticked = true;
    await inSettings(() => transfer.importSettingsFromFile());
    stop();
    const now = said as Said | null;
    const f = now?.f;
    expect(f?.kind === "done" && [f.text, f.tone, f.undo?.label]).toEqual([
      "Couldn't save before restarting, so Kinetic is still running",
      "warn",
      "Undo",
    ]);
    // the Undo is the import's: it puts the settings back
    if (f?.kind === "done") await inSettings(() => f.undo?.run());
    expect(bridge.restore).toHaveBeenCalledWith([{ id: LANGUAGE, had: true, value: "en" }]);
  });
});
