/**
 * Quitting waits for the settings writes (issue #113): every store's write in flight and the one
 * folded behind it land before the app exits, within `FLUSH_WAIT_MS`; a write that never ends is
 * logged and the quit goes on. Real timers: the bound is real time, as at a real quit.
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ioOf, REAL_IO, slowIo } from "../../src/main/atomic-file.js";
import { SettingsService, SettingsStores } from "../../src/main/settings.js";
import { FLUSH_WAIT_MS, flushStores } from "../../src/main/store-flush.js";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "kinetic-flush-"));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("flushStores", () => {
  it("a change made right before quit on a slow disk is on disk once it resolves", async () => {
    const service = new SettingsService(await SettingsStores.load(dir, slowIo(REAL_IO, 40)));
    void service.state.update({ lastProject: "/p/a" });
    void service.state.update({ lastProject: "/p/b" });
    const log = vi.fn();
    expect(await flushStores([() => service.whenWritten()], log)).toBe(true);
    expect(JSON.parse(readFileSync(join(dir, "state.json"), "utf8")).lastProject).toBe("/p/b");
    expect(log).not.toHaveBeenCalled();
  });

  it("a write that never ends doesn't hold the quit past the bound: logged, and it goes on", async () => {
    const stuck = ioOf({
      writeFile: (path, data) =>
        path.includes("state.json.") ? new Promise<void>(() => {}) : REAL_IO.writeFile(path, data),
    });
    const service = new SettingsService(await SettingsStores.load(dir, stuck));
    void service.state.update({ lastProject: "/p/a" });
    const log = vi.fn();
    const start = Date.now();
    expect(await flushStores([() => service.whenWritten()], log, 50)).toBe(false);
    expect(Date.now() - start).toBeLessThan(2000);
    expect(log).toHaveBeenCalledWith(
      "Settings writes still running at quit",
      expect.objectContaining({ waitedMs: 50 }),
    );
  });

  it("a wait that fails is logged, not thrown", async () => {
    const log = vi.fn();
    expect(await flushStores([() => Promise.reject(new Error("no"))], log)).toBe(false);
    expect(log).toHaveBeenCalledWith("Settings writes failed at quit", { error: "Error: no" });
  });

  it("bounds the wait at 5 s, as the app's ending bounds its stop", () => {
    expect(FLUSH_WAIT_MS).toBe(5000);
  });
});
