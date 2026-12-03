import { EventEmitter } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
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

function deps(calls: string[], over: Partial<Parameters<typeof endSession>[0]> = {}) {
  return {
    markCleanExit: () => calls.push("mark"),
    flushSettings: async () => {
      calls.push("settings");
    },
    flushDiagnostics: async () => {
      calls.push("diagnostics");
    },
    ...over,
  };
}

describe("Windows logoff and shutdown (session-end)", () => {
  it("on Windows, session-end marks a clean exit first, then flushes settings and diagnostics", async () => {
    const win = new EventEmitter();
    const calls: string[] = [];
    handleSessionEnd({ platform: "win32", window: win, ...deps(calls) });
    win.emit("session-end");
    // the marker is written synchronously in the event, before Windows can end the process
    expect(calls[0]).toBe("mark");
    await vi.waitFor(() => expect(calls).toEqual(["mark", "settings", "diagnostics"]));
  });

  it("on Linux and macOS it adds no listener (will-quit and SIGTERM cover them)", () => {
    for (const platform of ["linux", "darwin"] as const) {
      const win = new EventEmitter();
      handleSessionEnd({ platform, window: win, ...deps([]) });
      expect(win.listenerCount("session-end")).toBe(0);
    }
  });

  it("a failing flush doesn't skip the other one, and nothing rejects", async () => {
    const calls: string[] = [];
    await endSession(
      deps(calls, {
        flushSettings: () => Promise.reject(new Error("disk full")),
      }),
    );
    expect(calls).toEqual(["mark", "diagnostics"]);
    await expect(
      endSession(
        deps([], {
          markCleanExit: () => {
            throw new Error("x");
          },
        }),
      ),
    ).resolves.toBeUndefined();
  });

  it("with the real marker and settings: the next launch sees no crash, and the settings are on disk", async () => {
    const userData = tempDir();
    markRunning(userData);
    const { store } = await SettingsStore.load(userData);
    void store.update({ uiScale: 1.25 }); // still being written when the session ends
    const win = new EventEmitter();
    handleSessionEnd({
      platform: "win32",
      window: win,
      markCleanExit: () => markCleanExit(userData),
      flushSettings: () => store.flush(),
      flushDiagnostics: async () => {},
    });
    expect(lastSession(userData, []).crashed).toBe(true); // what a logoff leaves today
    win.emit("session-end");
    expect(lastSession(userData, []).crashed).toBe(false);
    await vi.waitFor(() => {
      const saved = JSON.parse(readFileSync(join(userData, "settings.json"), "utf8"));
      expect(saved.uiScale).toBe(1.25);
    });
  });
});

describe("SettingsStore.flush", () => {
  it("resolves after every earlier update is written, failed ones included", async () => {
    const dir = tempDir();
    const { store } = await SettingsStore.load(dir);
    void store.update({ uiScale: 1.5 });
    const bad = store.update({ uiScale: -1 }).catch(() => "rejected");
    await store.flush();
    expect(JSON.parse(readFileSync(join(dir, "settings.json"), "utf8")).uiScale).toBe(1.5);
    expect(await bad).toBe("rejected");
  });
});
