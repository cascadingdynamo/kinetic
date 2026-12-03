import { EventEmitter } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { lastSession, markCleanExit, markRunning } from "../../src/main/crash-marker.js";
import { endSession, handleSessionEnd } from "../../src/main/session-end.js";
import { SettingsStore } from "../../src/main/settings.js";

const temps: string[] = [];
afterEach(() => {
  for (const d of temps.splice(0)) rmSync(d, { recursive: true, force: true });
});
const tempDir = () => {
  const d = mkdtempSync(join(tmpdir(), "kinetic-session-end-"));
  temps.push(d);
  return d;
};
const savedScale = (dir: string) =>
  (JSON.parse(readFileSync(join(dir, "settings.json"), "utf8")) as { uiScale: number }).uiScale;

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

  it("with the real marker and settings: by the time emit returns, the next launch sees no crash and the settings are on disk", async () => {
    const userData = tempDir();
    markRunning(userData);
    const { store } = await SettingsStore.load(userData);
    await store.update({ uiScale: 1.5 });
    // a change still queued, which the process would never get to write
    const queued = store.update({ uiScale: 1.25 });
    const win = new EventEmitter();
    handleSessionEnd({
      platform: "win32",
      window: win,
      markCleanExit: () => markCleanExit(userData),
      flushSettings: () => store.flushSync({ lastProject: "/p" }),
      flushDiagnostics: () => {},
    });
    expect(lastSession(userData, []).crashed).toBe(true); // what a logoff leaves today
    win.emit("session-end");
    expect(lastSession(userData, []).crashed).toBe(false);
    expect(savedScale(userData)).toBe(1.25);
    expect(JSON.parse(readFileSync(join(userData, "settings.json"), "utf8")).lastProject).toBe(
      "/p",
    );
    await queued;
  });
});

describe("SettingsStore.flushSync", () => {
  it("if working out the last patch throws, the rest is still written", async () => {
    const dir = tempDir();
    const { store } = await SettingsStore.load(dir);
    const a = store.update({ uiScale: 1.5 });
    expect(() =>
      store.flushSync(() => {
        throw new Error("window gone");
      }),
    ).not.toThrow();
    expect(savedScale(dir)).toBe(1.5);
    await a;
  });

  it("writes the settings, queued updates and the patch before it returns, skipping ones that don't validate", async () => {
    const dir = tempDir();
    const { store } = await SettingsStore.load(dir);
    const a = store.update({ uiScale: 1.5 });
    const bad = store.update({ uiScale: -1 }).catch(() => "rejected");
    store.flushSync({ lastProject: "/x" });
    const saved = JSON.parse(readFileSync(join(dir, "settings.json"), "utf8"));
    expect(saved.uiScale).toBe(1.5);
    expect(saved.lastProject).toBe("/x");
    expect(store.get().lastProject).toBe("/x");
    await a;
    expect(await bad).toBe("rejected");
  });
});
