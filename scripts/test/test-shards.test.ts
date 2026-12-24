import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs script
import * as shards from "../test-shards.mjs";
import DurationSequencer, { orderByDuration } from "./duration-sequencer.js";

const {
  listIntegrationFiles,
  measuredFromReport,
  splitShards,
  shardFiles,
  balancedShard,
  expandBalancedShard,
  guardVerdict,
  staleTimings,
  mergeDurations,
  fileSeconds,
} = shards;

const names = (n: number) => Array.from({ length: n }, (_, i) => `f${i}.test.ts`);
/** A skewed sample like the real suite: a few heavy files and a tail of light ones. */
const SAMPLE: Record<string, number> = {
  "a.test.ts": 870,
  "b.test.ts": 860,
  "c.test.ts": 476,
  "d.test.ts": 370,
  "e.test.ts": 339,
  "f.test.ts": 326,
  "g.test.ts": 313,
  "h.test.ts": 297,
  "i.test.ts": 285,
  "j.test.ts": 253,
  "k.test.ts": 205,
  "l.test.ts": 190,
  "m.test.ts": 185,
  "n.test.ts": 169,
  "o.test.ts": 103,
  "p.test.ts": 92,
  "q.test.ts": 69,
  "r.test.ts": 44,
  "s.test.ts": 38,
  "t.test.ts": 25,
};
const total = (fs: string[], d: Record<string, number>) => fs.reduce((s, f) => s + (d[f] ?? 0), 0);

describe("splitShards", () => {
  it("is deterministic: the same input in any order gives the same shards", () => {
    const files = Object.keys(SAMPLE);
    const a = splitShards(files, SAMPLE, 3);
    const b = splitShards([...files].reverse(), SAMPLE, 3);
    expect(b).toEqual(a);
    expect(splitShards(files, SAMPLE, 3)).toEqual(a);
  });

  it("puts every file in exactly one shard", () => {
    const files = Object.keys(SAMPLE);
    for (const n of [1, 2, 3, 4, 7]) {
      const out: string[][] = splitShards(files, SAMPLE, n);
      expect(out).toHaveLength(n);
      expect(out.flat().sort()).toEqual([...files].sort());
    }
  });

  it("keeps the shards balanced on a skewed sample", () => {
    const sums = (splitShards(Object.keys(SAMPLE), SAMPLE, 3) as string[][]).map((s) =>
      total(s, SAMPLE),
    );
    const mean = total(Object.keys(SAMPLE), SAMPLE) / 3;
    expect(Math.max(...sums)).toBeLessThanOrEqual(mean * 1.05);
    expect(Math.min(...sums)).toBeGreaterThanOrEqual(mean * 0.95);
  });

  it("beats splitting by file count, which put the heavy files together", () => {
    const files = Object.keys(SAMPLE);
    const byCount = [0, 1, 2].map((i) => files.filter((_, k) => k % 3 === i));
    const worstByCount = Math.max(...byCount.map((s) => total(s, SAMPLE)));
    const worst = Math.max(
      ...(splitShards(files, SAMPLE, 3) as string[][]).map((s) => total(s, SAMPLE)),
    );
    expect(worst).toBeLessThan(worstByCount);
  });

  it("gives a file missing from the list the average of the listed ones", () => {
    // two listed (100 and 300: average 200) and two new files: each counts as 200
    const out: string[][] = splitShards(
      ["x.test.ts", "y.test.ts", "new1.test.ts", "new2.test.ts"],
      { "x.test.ts": 100, "y.test.ts": 300 },
      2,
    );
    expect(out.flat().sort()).toEqual(["new1.test.ts", "new2.test.ts", "x.test.ts", "y.test.ts"]);
    // y (300) alone vs x + new1 + new2 (100 + 200 + 200) would be lopsided; 300 + 200 vs 200 + 100 + 200 fits
    expect(fileSeconds("new1.test.ts", { "x.test.ts": 100, "y.test.ts": 300 })).toBe(200);
  });

  it("works with no list at all: every file counts the same", () => {
    const out: string[][] = splitShards(names(7), {}, 3);
    expect(out.map((s) => s.length).sort()).toEqual([2, 2, 3]);
  });

  it("ignores listed files that no longer exist", () => {
    const out: string[][] = splitShards(["a.test.ts"], { "a.test.ts": 5, "gone.test.ts": 999 }, 2);
    expect(out.flat()).toEqual(["a.test.ts"]);
  });

  it("rejects a bad shard count", () => {
    expect(() => splitShards(["a"], {}, 0)).toThrow();
    expect(() => splitShards(["a"], {}, 1.5)).toThrow();
  });
});

describe("shardFiles", () => {
  it("returns the files of shard index (1-based) of count", () => {
    const files = Object.keys(SAMPLE);
    const all = splitShards(files, SAMPLE, 3);
    for (const i of [1, 2, 3]) expect(shardFiles(files, SAMPLE, i, 3)).toEqual(all[i - 1]);
  });
  it("rejects an index outside 1..count", () => {
    expect(() => shardFiles(["a"], {}, 0, 2)).toThrow();
    expect(() => shardFiles(["a"], {}, 3, 2)).toThrow();
  });
});

describe("expandBalancedShard", () => {
  const files = Object.keys(SAMPLE);
  it("leaves arguments without the flag alone", () => {
    const args = ["--silent=false", "app-look"];
    expect(expandBalancedShard(args, files, SAMPLE, "dir")).toEqual(args);
  });
  it("replaces the flag with the shard's files as vitest filters, other arguments kept", () => {
    const out: string[] = expandBalancedShard(
      ["--silent=false", "--balanced-shard=2/3"],
      files,
      SAMPLE,
      "apps/x",
    );
    expect(out[0]).toBe("--silent=false");
    expect(out.slice(1)).toEqual(shardFiles(files, SAMPLE, 2, 3).map((f: string) => `apps/x/${f}`));
  });
  it("rejects a malformed flag", () => {
    for (const bad of ["--balanced-shard=", "--balanced-shard=1", "--balanced-shard=4/3"]) {
      expect(() => expandBalancedShard([bad], files, SAMPLE, "d")).toThrow(/balanced-shard/);
      expect(() => balancedShard([bad], files, SAMPLE)).toThrow(/balanced-shard/);
    }
  });
  it("balancedShard: the shard's files, the runner's own choice; null without the flag", () => {
    expect(balancedShard(["--balanced-shard=2/3", "-t", "x"], files, SAMPLE)).toEqual(
      shardFiles(files, SAMPLE, 2, 3),
    );
    expect(balancedShard(["app-look"], files, SAMPLE)).toBeNull();
  });
});

describe("guardVerdict", () => {
  const MIN = 40; // the shards' limit in ci.yml, 2400 s
  it("is quiet at or below 75% of the timeout", () => {
    expect(guardVerdict(1800, MIN).level).toBe("ok");
  });
  it("warns above 75%", () => {
    const v = guardVerdict(1801, MIN);
    expect(v.level).toBe("warn");
    expect(v.message).toMatch(/^::warning::/);
  });
  it("fails above 90% and says to rebalance or add a shard", () => {
    const v = guardVerdict(2161, MIN);
    expect(v.level).toBe("fail");
    expect(v.message).toMatch(/^::error::/);
    expect(v.message).toMatch(/rebalance/i);
    expect(v.message).toMatch(/add a shard/i);
  });
  it("still warns, not fails, at exactly 90%", () => {
    expect(guardVerdict(2160, MIN).level).toBe("warn");
  });
  it("counts at most a minute of setup, so a slow package install alone only warns", () => {
    // 200 s of setup and 2000 s of tests: 2200 s of the job, 2060 s counted
    const v = guardVerdict(2200, MIN, 200);
    expect(v.level).toBe("warn");
    expect(v.message).toMatch(/2200 s, 92%.*200 s of setup/);
    // tests that are too long fail whatever the setup took; a normal setup counts in full
    expect(guardVerdict(2301, MIN, 200).level).toBe("fail");
    expect(guardVerdict(2161, MIN, 60).level).toBe("fail");
  });
});

describe("stale integration timings (#313)", () => {
  it("needs both more than double and over 120 extra seconds, and fails above quadruple", () => {
    const check = (listed: number, seconds: number) =>
      staleTimings({ file: listed }, { file: seconds * 1000 });
    expect(check(200, 400)).toEqual([]);
    expect(check(10, 130)).toEqual([]);
    expect(check(200, 400.001)[0].level).toBe("warn");
    expect(check(100, 400)[0].level).toBe("warn");
    expect(check(100, 400.001)[0].level).toBe("fail");
    expect(staleTimings({}, { unlisted: 500_000 })).toEqual([]);
    expect(check(287, 766.8171)[0].message).toMatch(/::warning::.*file.*766\.817 s.*287 s/);
  });

  it("checks both reports independently of the job timeout, even when one is absent", () => {
    const cwd = mkdtempSync(join(tmpdir(), "kinetic-timing-"));
    const script = join(dirname(shards.DURATIONS_FILE), "test-shards.mjs");
    const run = (elapsed = 0, setup?: number) => {
      const started = Date.now() / 1000 - elapsed;
      // CI passes an empty value when the job failed before its tests
      const tests = setup === undefined ? "" : String(started + setup);
      return spawnSync(
        process.execPath,
        [
          ...[script, "guard", "--started", String(started), "--timeout-min", "40"],
          ...["--tests-started", tests],
        ],
        { cwd, encoding: "utf8", timeout: 60_000 },
      );
    };
    const durations = shards.readDurations();
    const report = (path: string, file: string, factor: number) => {
      const name = `${shards.INTEGRATION_DIR}/${file}`;
      const endTime = durations[file] * factor * 1000;
      writeFileSync(
        join(cwd, path),
        JSON.stringify({ testResults: [{ name, startTime: 0, endTime }] }),
      );
    };
    try {
      expect(run(2161).status).toBe(1);
      expect(run(2200, 200)).toMatchObject({
        status: 0,
        stdout: expect.stringContaining("::warning::"),
      });
      report("integration-timing.json", "app-settings-window.test.ts", 3);
      expect(run()).toMatchObject({ status: 0, stdout: expect.stringContaining("::warning::") });
      writeFileSync(join(cwd, "integration-timing.json"), "{");
      report("integration-timing.alone.json", "app-timeline-frames.alone.test.ts", 200);
      const result = run();
      expect(result.status).toBe(1);
      expect(result.stdout).toMatch(/::warning::.*integration-timing.json/);
      expect(result.stdout).toMatch(/::error::.*app-timeline-frames.alone.test.ts/);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });
});

describe("mergeDurations", () => {
  it("replaces measured files, keeps the others, and rounds to seconds", () => {
    const merged = mergeDurations({ "a.test.ts": 10, "b.test.ts": 20 }, { "a.test.ts": 12_400 });
    expect(merged).toEqual({ "a.test.ts": 12, "b.test.ts": 20 });
  });
  it("adds new files and sorts the keys", () => {
    const merged = mergeDurations({ "b.test.ts": 1 }, { "a.test.ts": 3000 });
    expect(Object.keys(merged)).toEqual(["a.test.ts", "b.test.ts"]);
  });
  it("drops files that no longer exist when given the current file list", () => {
    const merged = mergeDurations({ "a.test.ts": 1, "gone.test.ts": 9 }, {}, ["a.test.ts"]);
    expect(merged).toEqual({ "a.test.ts": 1 });
  });
});

describe("the CI wiring and the checked-in list", () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
  const ci = readFileSync(join(root, ".github", "workflows", "ci.yml"), "utf8");

  it("the guard's timeout is the job's timeout", () => {
    const job = /^ {4}timeout-minutes: (.+matrix\.timeout.+)$/m.exec(ci)?.[1];
    expect(job).toContain("matrix.timeout || 40");
    expect(/TIMEOUT_MIN: (\$\{\{.+?\}\})/.exec(ci)?.[1]).toBe(job);
  });

  it("the guard gets the time the tests started, noted as the test step begins", () => {
    const step = ci.slice(ci.indexOf("- name: Integration tests"));
    expect(step).toMatch(/run: \|\n +echo "TESTS_STARTED=\$\(date \+%s\)" >> "\$GITHUB_ENV"\n/);
    expect(ci).toContain('--tests-started "$TESTS_STARTED"');
  });

  it("the matrix has as many shards as the runner is told to split into", () => {
    const entries = [...ci.matchAll(/shard: "(\d+)"/g)].map((m) => Number(m[1]));
    const slow = entries.filter((n) => n > 0);
    expect(slow).toEqual(slow.map((_, i) => i + 1));
    expect(ci).toContain(`--balanced-shard={0}/${slow.length}`);
    // GitHub's ruleset requires these jobs by name: a total in it would rename them all each time
    expect(ci).toContain("(slow disk {0})");
  });

  it("Windows covers every integration file on isolated desktops", () => {
    const workflow = readFileSync(join(root, ".github", "workflows", "windows.yml"), "utf8");
    const matrix = /shard: (\[[0-9, ]+\])/.exec(workflow)?.[1];
    const entries: number[] = JSON.parse(matrix ?? "[]");
    expect(entries.length).toBeGreaterThan(0);
    expect(workflow).toContain("--maxWorkers=1");
    expect(workflow).toContain(`--balanced-shard=\${{ matrix.shard }}/${entries.length}`);
    const files: string[] = listIntegrationFiles(root);
    const durations = JSON.parse(
      readFileSync(join(root, "scripts", "integration-durations.json"), "utf8"),
    ).files;
    const assigned = entries.flatMap((i) => shardFiles(files, durations, i, entries.length));
    expect(assigned.sort()).toEqual(files.sort());
  });

  it("every integration test file has a time in the list, and the list names no gone file", () => {
    const files: string[] = listIntegrationFiles(root);
    const listed = Object.keys(
      JSON.parse(readFileSync(join(root, "scripts", "integration-durations.json"), "utf8")).files,
    );
    expect(files.filter((f: string) => !listed.includes(f))).toEqual([]);
    expect(listed.filter((f: string) => !files.includes(f))).toEqual([]);
  });
});

describe("listIntegrationFiles", () => {
  it("finds test files in subfolders too, as relative paths", () => {
    const tmp = mkdtempSync(join(tmpdir(), "kinetic-shards-"));
    try {
      const dir = join(tmp, "apps", "desktop", "test", "integration");
      mkdirSync(join(dir, "sub"), { recursive: true });
      for (const f of ["a.test.ts", "helper.ts", "sub/b.test.ts"]) writeFileSync(join(dir, f), "");
      expect(listIntegrationFiles(tmp)).toEqual(["a.test.ts", "sub/b.test.ts"]);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe("measuredFromReport", () => {
  it("never counts a missing start as time since the epoch", () => {
    const name = "apps/desktop/test/integration/a.test.ts";
    const testResults = [{ name, startTime: null, endTime: 1_700_000_000_000 }];
    expect(measuredFromReport({ testResults })).toEqual({});
  });

  it("keys each file by its path under the integration folder", () => {
    const root = "/w/apps/desktop/test/integration";
    const out = measuredFromReport({
      testResults: [
        { name: `${root}/a.test.ts`, startTime: 1000, endTime: 3500 },
        { name: `${root}/sub/b.test.ts`, startTime: 0, endTime: 100 },
        { name: "/w/other/c.test.ts", startTime: 0, endTime: 100 },
      ],
    });
    expect(out).toEqual({ "a.test.ts": 2500, "sub/b.test.ts": 100 });
  });
});

describe("orderByDuration", () => {
  const d = { "big.test.ts": 800, "mid.test.ts": 100, "b.test.ts": 100 };
  const id = (s: string) => s;
  it("runs the heaviest first, ties by name, an unlisted file as the average", () => {
    // average of 800, 100, 100 is 333: new sits between big and the 100 s files
    expect(
      orderByDuration(["mid.test.ts", "new.test.ts", "big.test.ts", "b.test.ts"], id, d),
    ).toEqual(["big.test.ts", "new.test.ts", "b.test.ts", "mid.test.ts"]);
  });
  it("does not depend on the input order", () => {
    const a = ["mid.test.ts", "big.test.ts", "b.test.ts"];
    expect(orderByDuration([...a].reverse(), id, d)).toEqual(orderByDuration(a, id, d));
  });
});

describe("DurationSequencer.sort", () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
  const spec = (rel: string) =>
    ({
      moduleId: join(root, rel),
      project: { name: "p", config: { isolate: true, sequence: { groupOrder: 0 } } },
    }) as never;
  // no cached results: vitest's own order is by file size, larger first
  const sequencer = new DurationSequencer({
    cache: { getTestSpecificationResult: () => undefined },
  } as never);
  const I = "apps/desktop/test/integration";

  it("orders integration files heaviest first by the list", async () => {
    const out = await sequencer.sort([
      spec(`${I}/cli.test.ts`),
      spec(`${I}/app-inspector.test.ts`),
      spec(`${I}/app-look.test.ts`),
    ]);
    expect(out.map((f) => basename(f.moduleId))).toEqual([
      "app-inspector.test.ts",
      "app-look.test.ts",
      "cli.test.ts",
    ]);
  });

  it("leaves other files in vitest's order (by size), not the list's", async () => {
    // the list knows neither; by size, the larger file goes first whatever the names say
    const small = "scripts/is-main.mjs";
    const large = "scripts/heavy-lock.mjs";
    const out = await sequencer.sort([spec(small), spec(large)]);
    expect(out.map((f) => basename(f.moduleId))).toEqual(["heavy-lock.mjs", "is-main.mjs"]);
  });
});
