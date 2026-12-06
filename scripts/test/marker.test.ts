import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
// @ts-expect-error plain .mjs script
import { procState } from "../heavy-lock.mjs";
import {
  jsonMarker,
  markerCode,
  markerPid,
  waitForMarker,
  waitUntil,
  writeMarker,
} from "./marker.js";

const dir = mkdtempSync(join(tmpdir(), "kinetic-marker-test-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("reading a marker (#158, #164)", () => {
  // A wait the test outlives stops at the test's end and fails the test with the check's last
  // error. it.fails: that failure is the point (the hook's error is the test's).
  it.fails("waitUntil fails the test that ended while it waited, naming the last check", async () => {
    void waitUntil(() => {
      throw new Error("not yet");
    }).catch(() => {});
    await new Promise((r) => setTimeout(r, 0));
  });
  it("waitUntil stops polling at the test's end, naming the last check", async () => {
    vi.useFakeTimers();
    try {
      let checks = 0;
      let stop = () => {};
      const waiting = waitUntil(
        () => {
          checks++;
          throw new Error("not yet");
        },
        { interval: 20, onEnd: (s) => (stop = s) },
      ).catch((e: unknown) => e);
      await vi.advanceTimersByTimeAsync(100);
      expect(checks).toBeGreaterThan(1);
      // the test's end: its hook fails it, naming the last check
      expect(stop).toThrow(/the test ended while waiting \(last check: Error: not yet\)/);
      await vi.advanceTimersByTimeAsync(20);
      expect(String(await waiting)).toMatch(/the test ended while waiting/);
      const seen = checks;
      await vi.advanceTimersByTimeAsync(200);
      expect(checks).toBe(seen);
    } finally {
      vi.useRealTimers();
    }
  });

  it("markerPid refuses anything but a whole pid", () => {
    const m = join(dir, "pid");
    for (const bad of ["", "12x", "0", "-3", " 12", "1.5"]) {
      writeFileSync(m, bad);
      expect(() => markerPid(m), JSON.stringify(bad)).toThrow();
    }
    writeFileSync(m, "4242");
    expect(markerPid(m)).toBe(4242);
  });
  it("jsonMarker refuses half an object, nothing, or not an object", () => {
    const m = join(dir, "json");
    for (const bad of ["", '{"pid": 12', '{"pid":', "12", "null", "[1]"]) {
      writeFileSync(m, bad);
      expect(() => jsonMarker(m), JSON.stringify(bad)).toThrow();
    }
    writeFileSync(m, '{"pid":12}');
    expect(jsonMarker(m)).toEqual({ pid: 12 });
  });
  it("a missing marker is not a value either", () => {
    expect(() => markerPid(join(dir, "none"))).toThrow();
    expect(() => jsonMarker(join(dir, "none"))).toThrow();
  });
});

describe("writing a marker", () => {
  it.skipIf(process.platform !== "linux")(
    "a marker caught mid-write is never there to be read; once there it is whole",
    async () => {
      // the writer stops itself after writing the temp file, before the rename
      const marker = join(dir, "mid");
      const code = markerCode(
        marker,
        'JSON.stringify({ pid: process.pid, big: "x".repeat(100000) })',
        'process.kill(process.pid, "SIGSTOP");',
      );
      const child = spawn(process.execPath, ["-e", code], { stdio: "ignore" });
      const exited = new Promise((r) => child.on("exit", r));
      try {
        await vi.waitFor(() => expect(procState(child.pid)).toBe("T"), { timeout: 15_000 });
        expect(existsSync(`${marker}.tmp`)).toBe(true);
        expect(existsSync(marker)).toBe(false);
        expect(() => jsonMarker(marker)).toThrow();
        child.kill("SIGCONT");
        const seen = await waitForMarker(marker, jsonMarker<{ pid: number; big: string }>);
        expect(seen.pid).toBe(child.pid);
        expect(seen.big).toHaveLength(100000);
        await exited;
      } finally {
        child.kill("SIGKILL");
      }
    },
    30_000,
  );
  it("writeMarker writes the writer's pid", async () => {
    const marker = join(dir, "pidw");
    const child = spawn(process.execPath, ["-e", writeMarker(marker)], { stdio: "ignore" });
    const exited = new Promise((r) => child.on("exit", r));
    expect(await waitForMarker(marker)).toBe(child.pid);
    await exited;
  });
});
