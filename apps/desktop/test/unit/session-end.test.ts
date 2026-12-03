import { EventEmitter } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { lastSession, markCleanExit, markRunning } from "../../src/main/crash-marker.js";
import { endSession, handleSessionEnd } from "../../src/main/session-end.js";
import { SettingsService, SettingsStores } from "../../src/main/settings.js";

const temps: string[] = [];
afterEach(() => {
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
    flushDiagnostics: () => calls.push("diagnostics"),
    ...over,
  };
}

// Electron ends the process as soon as the session-end listeners return, so nothing here awaits:
// whatever isn't done when emit() returns would never happen on Windows.
describe("Windows logoff and shutdown (session-end)", () => {
  it("on Windows, marks a clean exit, then writes settings and the log, all before emit returns", () => {
    const win = new EventEmitter();
    const calls: string[] = [];
    handleSessionEnd({ platform: "win32", window: win, ...deps(calls) });
    win.emit("session-end");
    expect(calls).toEqual(["mark", "settings", "diagnostics"]);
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
    expect(calls).toEqual(["diagnostics"]);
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
