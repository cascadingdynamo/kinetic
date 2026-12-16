import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { whenBackupsWritten } from "../../src/main/keyed-file.js";
import { outputLimits, REPORT_OUTPUT_LINES, startOutputRun } from "../../src/main/output-log.js";
import { SettingsService, SettingsStores } from "../../src/main/settings.js";
import {
  OUTPUT_DETAIL_MAX,
  OUTPUT_TEXT_MAX,
  type OutputEntry,
  parseOutputEntry,
} from "../../src/shared/output-entry.js";

const temps: string[] = [];
afterEach(async () => {
  await whenBackupsWritten();
  for (const d of temps.splice(0)) rmSync(d, { recursive: true, force: true });
});
const temp = () => {
  const d = mkdtempSync(join(tmpdir(), "kinetic-output-"));
  temps.push(d);
  return d;
};
const entry = (id: number, text = `line ${id}`): OutputEntry => ({
  id,
  time: 1_000 + id,
  level: "info",
  source: "Test",
  text,
});

describe("the output run file", () => {
  it("gets one JSON line per entry and latest.jsonl mirrors it", () => {
    const dir = temp();
    const run = startOutputRun(dir, new Date("2026-12-01T10:00:00Z"), 42);
    run.append(entry(1));
    run.append({ ...entry(2), level: "error", detail: "a\nb" });
    expect(run.path).toBe(join(dir, "output", "run-2026-12-01T10-00-00.000Z-42.jsonl"));
    const lines = readFileSync(run.path, "utf8").trimEnd().split("\n");
    expect(lines).toHaveLength(2);
    expect(JSON.parse(lines[1] as string)).toMatchObject({ id: 2, level: "error", detail: "a\nb" });
    expect(readFileSync(join(dir, "output", "latest.jsonl"), "utf8")).toBe(
      readFileSync(run.path, "utf8"),
    );
    expect(run.tail(1).map((e) => e.id)).toEqual([2]);
    expect(run.tail(50).map((e) => e.id)).toEqual([1, 2]);
  });

  it("a crash report gets exactly the last 50 entries of a longer run", () => {
    const run = startOutputRun(temp(), new Date("2026-12-01T10:00:00Z"), 42);
    for (let i = 1; i <= 60; i++) run.append(entry(i));
    const ids = run.tail(REPORT_OUTPUT_LINES).map((e) => e.id);
    expect(REPORT_OUTPUT_LINES).toBe(50);
    expect(ids).toEqual(Array.from({ length: 50 }, (_, i) => i + 11));
  });

  it("clears latest.jsonl at launch", () => {
    const dir = temp();
    const first = startOutputRun(dir, new Date("2026-12-01T10:00:00Z"), 1);
    first.append(entry(1));
    const second = startOutputRun(dir, new Date("2026-12-01T11:00:00Z"), 2);
    expect(readFileSync(join(dir, "output", "latest.jsonl"), "utf8")).toBe("");
    expect(second.tail(5)).toEqual([]);
  });

  it("hides the home folder in the saved text", () => {
    const dir = temp();
    const run = startOutputRun(dir);
    run.append({ ...entry(1, `Cannot read ${homedir()}/x`), detail: `at ${homedir()}/y.js` });
    const saved = readFileSync(run.path, "utf8");
    expect(saved).not.toContain(homedir());
    expect(run.tail(1)[0]?.text).toBe("Cannot read ~/x");
  });

  it("only the newest 10 run files are kept", () => {
    const dir = temp();
    for (let i = 0; i < 13; i++) {
      startOutputRun(dir, new Date(Date.UTC(2026, 11, 1, 10, i)), 100 + i);
    }
    const files = readdirSync(join(dir, "output")).filter((f) => f.startsWith("run-"));
    expect(files).toHaveLength(10);
    expect(files).not.toContain("run-2026-12-01T10-00-00.000Z-100.jsonl");
    expect(files).toContain("run-2026-12-01T10-12-00.000Z-112.jsonl");
    expect(existsSync(join(dir, "output", "latest.jsonl"))).toBe(true);
  });

  it("tail skips a damaged line and throws when the file is gone", () => {
    const dir = temp();
    const run = startOutputRun(dir);
    run.append(entry(1));
    writeFileSync(run.path, `${readFileSync(run.path, "utf8")}{not json\n`);
    expect(run.tail(5).map((e) => e.id)).toEqual([1]);
    rmSync(run.path);
    expect(() => run.tail(5)).toThrow();
  });
});

describe("the size of a run file", () => {
  it("stops at the cap with one final 'truncated' line", () => {
    const dir = temp();
    const run = startOutputRun(dir, new Date(), 1, { maxBytes: 600 });
    for (let i = 1; i <= 20; i++) run.append(entry(i, "x".repeat(40)));
    const saved = readFileSync(run.path, "utf8").trimEnd().split("\n");
    expect(saved.length).toBeLessThan(20);
    expect(JSON.parse(saved.at(-1) as string).text).toContain("truncated");
    expect(saved.filter((l) => l.includes("truncated"))).toHaveLength(1);
    expect(readFileSync(run.path, "utf8")).toBe(
      readFileSync(join(dir, "output", "latest.jsonl"), "utf8"),
    );
    expect(statSync(run.path).size).toBeLessThan(900);
  });
});

describe("retention from the settings (kinetic.output.runsKept, runSizeMb)", () => {
  /** A settings service on a temp folder with `values` set in settings.json. */
  async function settingsWith(values: Record<string, unknown>) {
    const service = new SettingsService(await SettingsStores.load(temp()));
    for (const [id, v] of Object.entries(values)) await service.set("user", id, v);
    return service;
  }

  it("defaults: 10 runs of 2 MB, as before the settings", async () => {
    expect(outputLimits(await settingsWith({}))).toEqual({
      keepRuns: 10,
      maxBytes: 2 * 1024 * 1024,
    });
  });

  it("with runsKept 3, a fourth run prunes the oldest", async () => {
    const limits = outputLimits(await settingsWith({ "kinetic.output.runsKept": 3 }));
    const dir = temp();
    for (let i = 0; i < 4; i++)
      startOutputRun(dir, new Date(Date.UTC(2026, 11, 1, 10, i)), 100 + i, limits);
    const files = readdirSync(join(dir, "output"))
      .filter((f) => f.startsWith("run-"))
      .sort();
    expect(files).toEqual([
      "run-2026-12-01T10-01-00.000Z-101.jsonl",
      "run-2026-12-01T10-02-00.000Z-102.jsonl",
      "run-2026-12-01T10-03-00.000Z-103.jsonl",
    ]);
  });

  it("never prunes the current run, even when a run file is dated later (a clock that was ahead)", () => {
    const dir = temp();
    startOutputRun(dir, new Date(Date.UTC(2026, 11, 1, 20, 0)), 7, { keepRuns: 1 });
    const now = startOutputRun(dir, new Date(Date.UTC(2026, 11, 1, 10, 0)), 8, { keepRuns: 1 });
    expect(existsSync(now.path)).toBe(true);
    const files = readdirSync(join(dir, "output")).filter((f) => f.startsWith("run-"));
    expect(files).toEqual(["run-2026-12-01T10-00-00.000Z-8.jsonl"]);
    // and with room for two, the newer-dated one stays beside it
    const dir2 = temp();
    startOutputRun(dir2, new Date(Date.UTC(2026, 11, 1, 20, 0)), 7, { keepRuns: 2 });
    startOutputRun(dir2, new Date(Date.UTC(2026, 11, 1, 9, 0)), 6, { keepRuns: 2 });
    const cur = startOutputRun(dir2, new Date(Date.UTC(2026, 11, 1, 10, 0)), 8, { keepRuns: 2 });
    expect(existsSync(cur.path)).toBe(true);
    expect(
      readdirSync(join(dir2, "output"))
        .filter((f) => f.startsWith("run-"))
        .sort(),
    ).toEqual(["run-2026-12-01T10-00-00.000Z-8.jsonl", "run-2026-12-01T20-00-00.000Z-7.jsonl"]);
  });

  it("with runSizeMb 1, a run stops at 1 MB", async () => {
    const limits = outputLimits(await settingsWith({ "kinetic.output.runSizeMb": 1 }));
    expect(limits.maxBytes).toBe(1024 * 1024);
    const run = startOutputRun(temp(), new Date(), 1, limits);
    // the largest entries the app lets through for most of it: each append waits for the disk
    const large = { text: "x".repeat(OUTPUT_TEXT_MAX), detail: "x".repeat(OUTPUT_DETAIL_MAX) };
    for (let i = 1; i <= 50; i++) run.append({ ...entry(i), ...large });
    expect(statSync(run.path).size).toBeLessThan(1024 * 1024 - 2 * 1100);
    const text = "x".repeat(1000);
    for (let i = 51; i <= 100; i++) run.append(entry(i, text));
    const size = statSync(run.path).size;
    expect(size).toBeLessThanOrEqual(1024 * 1024);
    expect(size).toBeGreaterThan(1024 * 1024 - 2 * 1100);
    const saved = readFileSync(run.path, "utf8").trimEnd().split("\n");
    expect(JSON.parse(saved.at(-1) as string).text).toContain("truncated");
  });

  it("a bad stored value uses the default", async () => {
    const stores = await SettingsStores.load(temp());
    await stores.user.set("kinetic.output.runsKept", 0);
    await stores.user.set("kinetic.output.runSizeMb", "big");
    expect(outputLimits(new SettingsService(stores))).toEqual({
      keepRuns: 10,
      maxBytes: 2 * 1024 * 1024,
    });
  });
});

describe("output:append validation", () => {
  it("rejects a malformed entry and caps long text", () => {
    expect(parseOutputEntry(null)).toBeNull();
    expect(parseOutputEntry("x")).toBeNull();
    expect(parseOutputEntry({ ...entry(1), level: "fatal" })).toBeNull();
    expect(parseOutputEntry({ ...entry(1), text: 5 })).toBeNull();
    expect(parseOutputEntry({ ...entry(1), id: "1" })).toBeNull();
    expect(parseOutputEntry({ ...entry(1), time: Number.NaN })).toBeNull();
    expect(parseOutputEntry({ ...entry(1), detail: 7 })).toBeNull();
    expect(parseOutputEntry({ ...entry(1), time: 1e20 })).toBeNull();
    expect(parseOutputEntry({ ...entry(1), time: 1.5 })).toBeNull();
    expect(parseOutputEntry({ ...entry(1), id: 2 ** 60 })).toBeNull();
    expect(parseOutputEntry({ ...entry(1), id: 0.5 })).toBeNull();
    expect(parseOutputEntry({ ...entry(1), time: 8.64e15 })).not.toBeNull();
    const long = parseOutputEntry({
      ...entry(1, "t".repeat(OUTPUT_TEXT_MAX + 50)),
      detail: "d".repeat(OUTPUT_DETAIL_MAX + 50),
      extra: "dropped",
    });
    expect(long?.text).toHaveLength(OUTPUT_TEXT_MAX);
    expect(long?.detail).toHaveLength(OUTPUT_DETAIL_MAX);
    expect(long).not.toHaveProperty("extra");
    expect(OUTPUT_TEXT_MAX).toBe(4096);
    expect(OUTPUT_DETAIL_MAX).toBe(16384);
    expect(parseOutputEntry(entry(3))).toEqual(entry(3));
  });
});
