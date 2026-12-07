/**
 * Frame-ceiling tests measure only the app under test (issue #297). In a run with other test
 * apps open beside them, every frame doubled and they failed on most PRs, though alone they
 * passed with room to spare. The runner runs files named `*.alone.test.ts` after the rest, one at
 * a time (planPasses in scripts/test-integration.mjs). These guards keep it so: a file that
 * watches for long tasks is an alone file, and the runner's passes cover every file once.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs script
import { isAloneFile, planPasses } from "../test-integration.mjs";
// @ts-expect-error plain .mjs script
import * as shards from "../test-shards.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const files: string[] = shards.listIntegrationFiles(ROOT);
const source = (f: string) => readFileSync(join(ROOT, shards.INTEGRATION_DIR, f), "utf8");

/** A frame ceiling: the page watches for long tasks (over 50 ms) and the test expects none. */
const FRAME_CEILING = /["']longtask["']/;

type Pass = { name: string; files: string[]; args: string[] };

describe("frame-ceiling tests run alone (#297)", () => {
  it("every integration file with a frame ceiling is named *.alone.test.ts", () => {
    const ceilings = files.filter((f) => FRAME_CEILING.test(source(f)));
    // the scan still finds the ceilings it is there for
    expect(ceilings.length).toBeGreaterThan(0);
    expect(ceilings.filter((f) => !isAloneFile(f))).toEqual([]);
  });

  it("an alone file holds only what needs the machine to itself: it has a frame ceiling", () => {
    // the alone pass runs its files one at a time, so each costs its whole time in series
    expect(files.filter((f) => isAloneFile(f) && !FRAME_CEILING.test(source(f)))).toEqual([]);
  });

  const covers = (passes: Pass[], want: string[]) => {
    const got = passes.flatMap((p) => p.files);
    expect([...got].sort()).toEqual([...want].sort());
    expect(new Set(got).size).toBe(got.length);
    for (const p of passes) {
      expect(p.files.every((f) => isAloneFile(f) === (p.name === "alone"))).toBe(true);
    }
    const alone = passes.find((p) => p.name === "alone");
    if (alone) expect(alone.args).toContain("--no-file-parallelism");
    // the alone pass comes last: nothing else of the run starts beside it
    const at = passes.findIndex((p) => p.name === "alone");
    expect(at === -1 || at === passes.length - 1).toBe(true);
  };

  it("a full run's passes cover every integration file exactly once", () => {
    covers(planPasses([], files), files);
  });

  it("each balanced shard's passes cover its files exactly once, alone files after the rest", () => {
    const durations = shards.readDurations();
    for (const count of [1, 2, 3, 4, 5]) {
      const all: string[] = [];
      for (let i = 1; i <= count; i++) {
        const args = shards.expandBalancedShard(
          [`--balanced-shard=${i}/${count}`],
          files,
          durations,
          shards.INTEGRATION_DIR,
        );
        const own: string[] = shards.shardFiles(files, durations, i, count);
        const passes: Pass[] = planPasses(args, files);
        covers(passes, own);
        all.push(...own);
      }
      expect(all.sort()).toEqual([...files].sort());
    }
  });
});
