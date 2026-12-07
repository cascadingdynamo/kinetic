import { EventEmitter } from "node:events";
import { mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { lastSession, markCleanExit, markRunning } from "../../src/main/crash-marker.js";
import { KeyedFile, whenBackupsWritten, writeJsonSync } from "../../src/main/keyed-file.js";
import { endSession, handleSessionEnd } from "../../src/main/session-end.js";
import { SettingsService, SettingsStores } from "../../src/main/settings.js";

const temps: string[] = [];
afterEach(async () => {
  await whenBackupsWritten();
  for (const d of temps.splice(0)) rmSync(d, { recursive: true, force: true });
});
const tempDir = () => {
  const d = mkdtempSync(join(tmpdir(), "kinetic-session-end-"));
  temps.push(d);
  return d;
};
const SCALE = "kinetic.appearance.uiScale";
const EDITOR = "kinetic.editing.editorCommand";
const readJson = (dir: string, name: string) =>
  JSON.parse(readFileSync(join(dir, name), "utf8")) as Record<string, unknown> & {
    values: Record<string, unknown>;
  };
const savedScale = (dir: string) => readJson(dir, "settings.json").values[SCALE];
const service = async (dir: string) => new SettingsService(await SettingsStores.load(dir));

function deps(calls: string[], over: Partial<Parameters<typeof endSession>[0]> = {}) {
  return {
    markCleanExit: () => calls.push("mark"),
    flushSettings: () => calls.push("settings"),
    flushProjectPrefs: () => calls.push("project"),
    flushDiagnostics: () => calls.push("diagnostics"),
    ...over,
  };
}

// Electron ends the process as soon as the session-end listeners return, so nothing here awaits:
// whatever isn't done when emit() returns would never happen on Windows.
describe("Windows logoff and shutdown (session-end)", () => {
  it("on Windows, marks a clean exit, then writes settings, project prefs and the log, all before emit returns", () => {
    const win = new EventEmitter();
    const calls: string[] = [];
    handleSessionEnd({ platform: "win32", window: win, ...deps(calls) });
    win.emit("session-end");
    expect(calls).toEqual(["mark", "settings", "project", "diagnostics"]);
  });

  it("logs the project changes a disk error kept unsaved, before the log is written", () => {
    const win = new EventEmitter();
    const calls: string[] = [];
    const logged: unknown[] = [];
    handleSessionEnd({
      platform: "win32",
      window: win,
      ...deps(calls, {
        keptChanges: () => 2,
        log: (message: string, data: Record<string, unknown>) => {
          calls.push("log");
          logged.push([message, data]);
        },
      }),
    });
    win.emit("session-end");
    expect(calls).toEqual(["mark", "settings", "project", "log", "diagnostics"]);
    expect(logged).toEqual([
      ["Ending: project changes not saved to project.json (Windows session end)", { count: 2 }],
    ]);
  });

  it("on Linux and macOS it adds no listener (will-quit and SIGTERM cover them)", () => {
    for (const platform of ["linux", "darwin"] as const) {
      const win = new EventEmitter();
      handleSessionEnd({ platform, window: win, ...deps([]) });
      expect(win.listenerCount("session-end")).toBe(0);
    }
  });

  it("a step that throws doesn't skip the others, and nothing throws out", () => {
    const calls: string[] = [];
    const boom = () => {
      throw new Error("disk full");
    };
    expect(() =>
      endSession(deps(calls, { markCleanExit: boom, flushSettings: boom })),
    ).not.toThrow();
    expect(calls).toEqual(["project", "diagnostics"]);
    calls.length = 0;
    endSession(deps(calls, { flushProjectPrefs: boom }));
    expect(calls).toEqual(["mark", "settings", "diagnostics"]);
  });

  it("with the real marker and settings: by the time emit returns, the next launch sees no crash and the settings and state are on disk", async () => {
    const userData = tempDir();
    markRunning(userData);
    const settings = await service(userData);
    await settings.set("user", SCALE, 1.5);
    // changes still queued, which the process would never get to write
    const queued = [
      settings.set("user", SCALE, 1.25),
      settings.set("machine", EDITOR, "kate {file}"),
      settings.state.update({ recent: ["/r"] }),
    ];
    const win = new EventEmitter();
    handleSessionEnd({
      platform: "win32",
      window: win,
      markCleanExit: () => markCleanExit(userData),
      flushSettings: () => settings.flushSync({ lastProject: "/p" }),
      flushProjectPrefs: () => {},
      flushDiagnostics: () => {},
    });
    expect(lastSession(userData, []).crashed).toBe(true); // what a logoff leaves today
    win.emit("session-end");
    expect(lastSession(userData, []).crashed).toBe(false);
    expect(savedScale(userData)).toBe(1.25);
    expect(readJson(userData, "machine.json").values[EDITOR]).toBe("kate {file}");
    const state = readJson(userData, "state.json");
    expect(state.lastProject).toBe("/p");
    expect(state.recent).toEqual(["/r"]);
    await Promise.all(queued);
  });
});

describe("SettingsService.flushSync", () => {
  it("if working out the state patch throws, the rest is still written", async () => {
    const dir = tempDir();
    const settings = await service(dir);
    const a = settings.set("user", SCALE, 1.5);
    const b = settings.state.update({ recent: ["/a"] });
    expect(() =>
      settings.flushSync(() => {
        throw new Error("window gone");
      }),
    ).not.toThrow();
    expect(savedScale(dir)).toBe(1.5);
    expect(readJson(dir, "state.json").recent).toEqual(["/a"]);
    await Promise.all([a, b]);
  });

  it("writes queued state updates and the patch before it returns, skipping ones that don't validate", async () => {
    const dir = tempDir();
    const settings = await service(dir);
    const a = settings.state.update({ recent: ["/a"] });
    const bad = settings.state
      .update({ recent: "nope" as unknown as string[] })
      .catch(() => "rejected");
    settings.flushSync({ lastProject: "/x" });
    const saved = readJson(dir, "state.json");
    expect(saved.recent).toEqual(["/a"]);
    expect(saved.lastProject).toBe("/x");
    expect(settings.state.get().lastProject).toBe("/x");
    await a;
    expect(await bad).toBe("rejected");
  });

  it("writes nothing when nothing is waiting (a file it never touched stays absent)", async () => {
    const dir = tempDir();
    const settings = await service(dir);
    settings.flushSync();
    expect(() => readJson(dir, "settings.json")).toThrow();
    expect(() => readJson(dir, "state.json")).toThrow();
  });

  it("a queued reset (a removed id) is flushed as removed", async () => {
    const dir = tempDir();
    const settings = await service(dir);
    await settings.set("user", SCALE, 1.5);
    const r = settings.reset("user", SCALE);
    settings.flushSync();
    expect(readJson(dir, "settings.json").values).not.toHaveProperty(SCALE);
    await r;
  });
});

describe("KeyedFile.flushSync", () => {
  it("re-runs a queued update's plan on the values the earlier queued writes give", async () => {
    const dir = tempDir();
    writeFileSync(
      join(dir, "settings.json"),
      JSON.stringify({ version: 2, values: { "test.a.count": 1, "test.a.gone": true } }),
    );
    const { file } = await KeyedFile.load(dir, "settings.json");
    const seen: Record<string, unknown>[] = [];
    const writes = [
      file.set("test.a.count", 5),
      // what an import does: works out its write from the values as they are when it runs
      file.update((values) => {
        seen.push({ ...values });
        return {
          patch: { "test.a.next": (values["test.a.count"] as number) + 1 },
          removed: ["test.a.gone"],
          result: "done",
        };
      }),
      file.update(() => {
        throw new Error("a caller's bug");
      }),
    ];
    file.flushSync();
    // the plan ran on the values with the queued set applied, not on the values at load
    expect(seen[0]).toEqual({ "test.a.count": 5, "test.a.gone": true });
    expect(readJson(dir, "settings.json").values).toEqual({ "test.a.count": 5, "test.a.next": 6 });
    const [, updated, threw] = await Promise.allSettled(writes);
    expect(updated).toEqual({ status: "fulfilled", value: "done" });
    expect(threw?.status).toBe("rejected");
  });
});

describe("writeJsonSync on a busy file (Windows: an antivirus scanner or indexer holds it)", () => {
  const busy = (code: string) => Object.assign(new Error(code), { code });
  /** The real writes, a rename that fails `fails` times with `code`, and a recorded wait. */
  function io(fails: number, code = "EBUSY") {
    const waits: number[] = [];
    let renames = 0;
    return {
      waits,
      renames: () => renames,
      io: {
        renameSync: (from: string, to: string) => {
          renames++;
          if (renames <= fails) throw busy(code);
          renameSync(from, to);
        },
        sleepSync: (ms: number) => {
          waits.push(ms);
        },
      },
    };
  }

  it("retries the rename a few times, briefly, then writes", () => {
    const dir = tempDir();
    for (const code of ["EBUSY", "EPERM", "EACCES"]) {
      const t = io(2, code);
      expect(writeJsonSync(dir, "state.json", { code }, t.io)).toBe(true);
      expect(readJson(dir, "state.json")).toEqual({ code });
      expect(t.waits).toHaveLength(2);
    }
  });

  it("gives up after a bounded wait: false, the old file whole, no temp file left", () => {
    const dir = tempDir();
    writeFileSync(join(dir, "state.json"), '{"old":true}');
    const t = io(Number.POSITIVE_INFINITY);
    expect(writeJsonSync(dir, "state.json", { old: false }, t.io)).toBe(false);
    expect(t.renames()).toBeLessThanOrEqual(4);
    expect(t.waits.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(200);
    expect(readJson(dir, "state.json")).toEqual({ old: true });
    expect(readdirSync(dir)).toEqual(["state.json"]);
  });

  it("any other error is not retried", () => {
    const dir = tempDir();
    const t = io(1, "ENOSPC");
    expect(writeJsonSync(dir, "state.json", {}, t.io)).toBe(false);
    expect(t.renames()).toBe(1);
    expect(t.waits).toEqual([]);
  });
});
