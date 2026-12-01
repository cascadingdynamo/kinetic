import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { CrashSummary } from "../../src/diagnostics/index.js";
import {
  clearFatalCrash,
  lastSession,
  markCleanExit,
  markFatalCrash,
  markRunning,
} from "../../src/main/crash-marker.js";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "kinetic-marker-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const T0 = new Date("2026-12-01T10:00:00.000Z");
const later = (s: number) => new Date(T0.getTime() + s * 1000).toISOString();
const report = (id: string, proc: CrashSummary["proc"], time: string): CrashSummary => ({
  id,
  time,
  kind: "exception",
  proc,
  message: "boom",
});

describe("crash marker", () => {
  it("is not a crash on the very first launch", () => {
    expect(lastSession(dir, [])).toEqual({ crashed: false });
  });

  it("marker present → crashed", () => {
    markRunning(dir, T0);
    expect(lastSession(dir, [])).toEqual({ crashed: true });
  });

  it("marker present → crashed, with the app report written since", () => {
    markRunning(dir, T0);
    const r = [report("a", "app", later(5)), report("b", "app", later(2))];
    expect(lastSession(dir, r)).toEqual({ crashed: true, reportId: "a" });
  });

  it("clean exit → not crashed", () => {
    markRunning(dir, T0);
    markCleanExit(dir);
    expect(lastSession(dir, [])).toEqual({ crashed: false });
  });

  it("a newer 'worker', 'host' or 'cli' report alone → not crashed", () => {
    markRunning(dir, T0);
    markCleanExit(dir);
    const r = [
      report("w", "worker", later(3)),
      report("h", "host", later(4)),
      report("c", "cli", later(5)),
    ];
    expect(lastSession(dir, r)).toEqual({ crashed: false });
  });

  it("a ui report from a session that then quit cleanly → not crashed", () => {
    markRunning(dir, T0);
    markCleanExit(dir, new Date(T0.getTime() + 10_000));
    expect(lastSession(dir, [report("u", "ui", later(3))])).toEqual({ crashed: false });
  });

  it("a newer 'ui' report → crashed with its id", () => {
    markRunning(dir, T0);
    markCleanExit(dir, new Date(T0.getTime() + 10_000));
    expect(lastSession(dir, [report("u", "ui", later(12))])).toEqual({
      crashed: true,
      reportId: "u",
    });
  });

  it("a report from before that session started does not count", () => {
    markRunning(dir, T0);
    markCleanExit(dir, new Date(T0.getTime() + 10_000));
    expect(lastSession(dir, [report("old", "ui", later(-3))])).toEqual({ crashed: false });
  });

  it("an unreadable marker counts as a crash", () => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "session.marker"), "{not json");
    expect(lastSession(dir, [])).toEqual({ crashed: true });
  });

  it("leaves no temporary files behind", () => {
    markRunning(dir, T0);
    markCleanExit(dir);
    expect(readdirSync(dir)).toEqual(["session.marker"]);
  });

  it("a fatal window crash, then a clean quit → crashed, with that session's ui report", () => {
    markRunning(dir, T0);
    markFatalCrash(dir, new Date(T0.getTime() + 5_000));
    markCleanExit(dir, new Date(T0.getTime() + 10_000));
    const r = [report("gone", "ui", later(5)), report("before", "ui", later(-30))];
    expect(lastSession(dir, r)).toEqual({ crashed: true, reportId: "gone" });
  });

  it("the fatal crash keeps showing at each launch until it is cleared (dismissed)", () => {
    markRunning(dir, T0);
    markFatalCrash(dir, new Date(T0.getTime() + 5_000));
    markCleanExit(dir, new Date(T0.getTime() + 10_000));
    // next launch: shown, but the user quits without dismissing
    expect(lastSession(dir, []).crashed).toBe(true);
    markRunning(dir, new Date(T0.getTime() + 60_000));
    markCleanExit(dir, new Date(T0.getTime() + 70_000));
    expect(lastSession(dir, []).crashed).toBe(true);
    clearFatalCrash(dir);
    expect(lastSession(dir, [])).toEqual({ crashed: false });
  });

  it("clearing when nothing is recorded is harmless", () => {
    expect(() => clearFatalCrash(dir)).not.toThrow();
  });

  it("a second fatal crash keeps the first one's window", () => {
    markRunning(dir, T0);
    markFatalCrash(dir, new Date(T0.getTime() + 5_000));
    markFatalCrash(dir, new Date(T0.getTime() + 8_000));
    markCleanExit(dir, new Date(T0.getTime() + 10_000));
    expect(lastSession(dir, [report("first", "ui", later(5))])).toEqual({
      crashed: true,
      reportId: "first",
    });
  });
});
