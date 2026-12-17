/** Which crash reports a start deletes: all but the newest, and never the one a launch shows (#424). */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  type CrashReport,
  listReports,
  newReportId,
} from "../../../src/diagnostics/crash-report.js";
import { initDiagnostics } from "../../../src/diagnostics/index.js";
import { KEPT_REPORTS, pruneReports } from "../../../src/diagnostics/prune.js";
import { lastSession, markRunning } from "../../../src/main/crash-marker.js";

/** The folder something holds open, as Windows lets a program do. */
const held = vi.hoisted(() => ({ name: "" }));
vi.mock("node:fs", async (original) => {
  const real = await original<typeof import("node:fs")>();
  const rmSync: typeof real.rmSync = (path, o) => {
    if (held.name && String(path).endsWith(held.name))
      throw Object.assign(new Error("held"), { code: "EBUSY" });
    real.rmSync(path, o);
  };
  return { ...real, rmSync };
});

let dir: string;
let crashes: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "kinetic-prune-"));
  crashes = join(dir, "crashes");
  vi.stubEnv("KINETIC_DIAGNOSTICS_DIR", dir);
});
afterEach(() => {
  held.name = "";
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

const start = () => initDiagnostics({ proc: "cli", appVersion: "1.2.3", capture: false });
/** The time of the report that is `n`th by age, and its id. */
const at = (n: number) => new Date(Date.UTC(2026, 0, 1) + n * 1000);
const idOf = (n: number) => `${at(n).toISOString().replace(/:/g, "-")}-abcdef`;
function write(n: number, proc: CrashReport["proc"] = "cli", id = idOf(n)) {
  mkdirSync(join(crashes, id), { recursive: true });
  const report = { id, time: at(n).toISOString(), kind: "exception", proc, message: `${n}` };
  writeFileSync(join(crashes, id, "report.json"), JSON.stringify(report));
  return id;
}
const ids = (from: number, to: number) =>
  Array.from({ length: to - from }, (_, i) => idOf(from + i));
const left = () => readdirSync(crashes).sort();

it("report ids sort by time", () => {
  vi.useFakeTimers();
  const times = [
    "2026-12-31T23:59:59.999Z",
    "2027-01-01T00:00:00.000Z",
    "2027-01-01T00:00:00.010Z",
  ];
  const made = times.map((t) => {
    vi.setSystemTime(new Date(t));
    return newReportId();
  });
  vi.useRealTimers();
  expect([...made].reverse().sort()).toEqual(made);
});

it("keeps the newest reports and deletes the older ones", () => {
  for (let n = 0; n < KEPT_REPORTS + 5; n++) write(n);
  start();
  expect(left()).toEqual(ids(5, KEPT_REPORTS + 5));
  start();
  expect(left()).toEqual(ids(5, KEPT_REPORTS + 5));
});

/** Fewer than a start keeps, for the rest. */
const KEEP = 4;
const prune = () => pruneReports(crashes, KEEP);

it("leaves alone what is not a report of Kinetic's, and what a link leads to", () => {
  const outside = join(dir, "outside");
  mkdirSync(outside);
  writeFileSync(join(outside, "report.json"), "{}");
  mkdirSync(join(crashes, "native"), { recursive: true });
  writeFileSync(join(crashes, "native", "report.json"), "{}");
  // no report in it: one that is being written, or something else
  mkdirSync(join(crashes, idOf(0)));
  write(1, "cli", "kept-by-hand");
  // "junction": a link Windows lets anyone make
  symlinkSync(outside, join(crashes, idOf(2)), "junction");
  const others = left();
  // a link inside a report goes, not what it leads to
  symlinkSync(outside, join(crashes, write(3), "more"), "junction");
  for (let n = 10; n < KEEP + 10; n++) write(n);
  prune();
  expect(left()).toEqual([...others, ...ids(10, KEEP + 10)].sort());
  expect(readdirSync(outside)).toEqual(["report.json"]);
  expect(existsSync(join(crashes, "native", "report.json"))).toBe(true);
});

it("a report that can't be deleted stops neither the start nor the other deletions", () => {
  for (let n = 0; n < KEEP + 3; n++) write(n);
  held.name = idOf(1);
  prune();
  expect(left()).toEqual([idOf(1), ...ids(3, KEEP + 3)]);
});

it("the report the next launch shows stays, whichever programs start before it", async () => {
  markRunning(dir, at(0));
  write(1, "ui");
  const shown = write(2, "app");
  for (let n = 3; n < 2 * KEEP; n++) write(n, n % 2 ? "cli" : "worker");
  for (let programs = 0; programs < 3; programs++) prune();
  expect(left()).toEqual([shown, ...ids(KEEP, 2 * KEEP)]);
  expect(lastSession(dir, await listReports(crashes))).toEqual({
    crashed: true,
    reportId: shown,
  });
  // a newer one of the window app's takes its place
  write(2 * KEEP, "ui");
  prune();
  expect(left()).toEqual(ids(KEEP + 1, 2 * KEEP + 1));
});
