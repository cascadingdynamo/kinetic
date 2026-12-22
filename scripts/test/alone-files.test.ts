/**
 * Frame-ceiling tests measure only the app under test (issue #297). In a run with other test
 * apps open beside them, every frame doubled and they failed on most PRs, though alone they
 * passed with room to spare. The runner runs files named `*.alone.test.ts` after the rest, one at
 * a time (planPasses in scripts/test-integration.mjs). These guards keep it so: a file that
 * watches for long tasks is an alone file, and the runner's passes cover every file once.
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, posix } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createVitest, type Vitest } from "vitest/node";
// @ts-expect-error plain .mjs script
import { isAloneFile, PASS_VAR, planPasses, splitArgs } from "../test-integration.mjs";
// @ts-expect-error plain .mjs script
import * as shards from "../test-shards.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const files: string[] = shards.listIntegrationFiles(ROOT);
/** The desktop app's test folder: the integration files and every helper they can import. */
const TEST_DIR = "apps/desktop/test";
const INTEGRATION = posix.relative(TEST_DIR, shards.INTEGRATION_DIR);

/** A frame ceiling: the page watches for long tasks (over 50 ms) and the test expects none. */
const FRAME_CEILING = /["'`]longtask["'`]/;
const WHY =
  "a file that watches for long tasks (a frame ceiling), or imports a helper that does, runs " +
  "with no other test app open: name it *.alone.test.ts (docs/guide/app-shell.md, Files that " +
  "run alone)";

/** The .ts files a source imports by a relative path (keys as in `sources`). */
function importsOf(file: string, source: string): string[] {
  const out: string[] = [];
  for (const m of source.matchAll(/(?:from|import)\s*\(?\s*["'](\.{1,2}\/[^"']+)["']/g)) {
    out.push(posix.join(posix.dirname(file), m[1] ?? "").replace(/\.js$/, ".ts"));
  }
  return out;
}

/**
 * Whether `file` holds a frame ceiling itself or reaches one through the files it imports.
 * `sources`: path (under the test folder, with `/`) to text.
 */
function reachesCeiling(
  file: string,
  sources: Map<string, string>,
  seen = new Set<string>(),
): boolean {
  if (seen.has(file)) return false;
  seen.add(file);
  const text = sources.get(file);
  if (text === undefined) return false;
  if (FRAME_CEILING.test(text)) return true;
  return importsOf(file, text).some((f) => reachesCeiling(f, sources, seen));
}

/** The test files of `sources` that reach a frame ceiling but are not alone files. Pure. */
function ceilingLeaks(sources: Map<string, string>): string[] {
  return [...sources.keys()].filter(
    (f) => f.endsWith(".test.ts") && !isAloneFile(f) && reachesCeiling(f, sources),
  );
}

/** The alone files of `sources` that reach no frame ceiling. Pure. */
function aloneWithoutCeiling(sources: Map<string, string>): string[] {
  return [...sources.keys()].filter((f) => isAloneFile(f) && !reachesCeiling(f, sources));
}

const sources = new Map<string, string>(
  readdirSync(join(ROOT, TEST_DIR), { recursive: true })
    .map((f) => String(f).split("\\").join("/"))
    .filter((f) => f.endsWith(".ts"))
    .map((f) => [f, readFileSync(join(ROOT, TEST_DIR, f), "utf8")]),
);

type Pass = { name: string; args: string[]; vars: Record<string, string> };
const FRAMES = "app-timeline-frames.alone.test.ts";

describe("the frame-ceiling guard finds what it is there for (#318 review, M1)", () => {
  it("a backtick longtask in a file that is not alone", () => {
    const s = new Map([["integration/a.test.ts", "ob.observe({ type: `longtask` });"]]);
    expect(ceilingLeaks(s)).toEqual(["integration/a.test.ts"]);
  });
  it("a file that is not alone importing a helper that watches for long tasks, at any depth", () => {
    const s = new Map([
      ["helpers/frames.ts", 'export const STATS = `ob.observe({ type: "longtask" })`;'],
      ["integration/timeline-window.ts", 'export { STATS } from "../helpers/frames.js";'],
      ["integration/b.test.ts", 'import { STATS } from "./timeline-window.js";'],
      ["integration/c.alone.test.ts", 'import { STATS } from "./timeline-window.js";'],
      ["integration/d.test.ts", 'import { x } from "./other.js";'],
      ["integration/other.ts", "export const x = 1;"],
    ]);
    expect(ceilingLeaks(s)).toEqual(["integration/b.test.ts"]);
    expect(aloneWithoutCeiling(s)).toEqual([]);
    expect(aloneWithoutCeiling(new Map([["integration/e.alone.test.ts", ""]]))).toEqual([
      "integration/e.alone.test.ts",
    ]);
  });
});

describe("frame-ceiling tests run alone (#297)", () => {
  it("every integration file with a frame ceiling is named *.alone.test.ts", () => {
    const ceilings = [...sources.keys()].filter((f) => reachesCeiling(f, sources));
    // the scan still finds the ceilings it is there for
    expect(ceilings.length).toBeGreaterThan(0);
    expect(ceilingLeaks(sources), WHY).toEqual([]);
  });

  it("an alone file holds only what needs the machine to itself: it has a frame ceiling", () => {
    // the alone pass runs its files one at a time, so each costs its whole time in series
    expect(
      aloneWithoutCeiling(sources),
      "an alone file runs in series, so it holds only frame ceilings (docs/guide/app-shell.md, " +
        "Files that run alone)",
    ).toEqual([]);
    // every alone file of the run's list is one the scan read
    for (const f of files.filter(isAloneFile))
      expect(sources.has(`${INTEGRATION}/${f}`)).toBe(true);
  });
  // Which files each pass runs is vitest's to say (#318 re-review, R1): the guards ask it, through
  // its own API and the run's config, with each pass's environment and file filters
  const vitestOf = new Map<string, Vitest>();
  beforeAll(async () => {
    for (const pass of ["together", "alone"]) {
      const before = process.env[PASS_VAR];
      process.env[PASS_VAR] = pass;
      try {
        const config = join(ROOT, "vitest.config.ts");
        vitestOf.set(
          pass,
          // the CLI turns on task locations itself when a filter has a line
          await createVitest("test", {
            config,
            project: ["integration"],
            watch: false,
            includeTaskLocation: true,
          }),
        );
      } finally {
        if (before === undefined) delete process.env[PASS_VAR];
        else process.env[PASS_VAR] = before;
      }
    }
  });
  afterAll(async () => {
    for (const v of vitestOf.values()) await v.close();
  });
  /** The integration files (names under its folder) vitest runs in `pass`. */
  const filesOf = async (pass: Pass): Promise<string[]> => {
    const v = vitestOf.get(pass.vars[PASS_VAR] ?? "");
    if (!v) throw new Error(`no vitest for pass ${pass.name}`);
    const specs = await v.globTestSpecifications(splitArgs(pass.args).filters);
    const dir = join(ROOT, shards.INTEGRATION_DIR) + "/";
    return specs.map((s) => s.moduleId.slice(dir.length).split("\\").join("/")).sort();
  };
  /** Each of `want` runs in exactly one pass, the alone files in the last, one at a time. */
  const covers = async (passes: Pass[], want: string[]) => {
    const per = await Promise.all(passes.map(filesOf));
    const got = per.flat();
    expect([...got].sort()).toEqual([...want].sort());
    expect(new Set(got).size).toBe(got.length);
    passes.forEach((p, i) => {
      expect(per[i]?.every((f) => isAloneFile(f) === (p.name === "alone"))).toBe(true);
    });
    const alone = passes.find((p) => p.name === "alone");
    if (alone) expect(alone.args).toContain("--no-file-parallelism");
    // the alone pass comes last: nothing else of the run starts beside it
    const at = passes.findIndex((p) => p.name === "alone");
    expect(at === -1 || at === passes.length - 1).toBe(true);
  };

  it("a full run's passes cover every integration file exactly once", async () => {
    await covers(planPasses([]), files);
  });

  it("a filter vitest matches ignoring case, or an absolute folder, puts the frames file only in the alone pass (I1)", async () => {
    const timeline = files.filter((f) => f.startsWith("app-timeline"));
    expect(timeline).toContain(FRAMES);
    await covers(planPasses(["App-Timeline"]), timeline);
    await covers(planPasses([join(ROOT, shards.INTEGRATION_DIR) + "/"]), files);
  });

  it("a line filter on the frames file runs it, in the alone pass (R1)", async () => {
    const passes: Pass[] = planPasses([`${shards.INTEGRATION_DIR}/${FRAMES}:40`]);
    expect(passes.map((p) => p.name)).toEqual(["alone"]);
    await covers(passes, [FRAMES]);
  });

  it("a filter that matches no file runs nothing in either pass (the runner then fails the run)", async () => {
    await covers(planPasses(["nothing-like-it"]), []);
  });

  it("each balanced shard's passes cover its files exactly once, alone files after the rest", async () => {
    const durations = shards.readDurations();
    for (const count of [1, 2, 3, 4, 5, 6]) {
      const all: string[] = [];
      for (let i = 1; i <= count; i++) {
        const args = shards.expandBalancedShard(
          [`--balanced-shard=${i}/${count}`],
          files,
          durations,
          shards.INTEGRATION_DIR,
        );
        const own: string[] = shards.shardFiles(files, durations, i, count);
        await covers(planPasses(args, { shard: own }), own);
        all.push(...own);
      }
      expect(all.sort()).toEqual([...files].sort());
    }
  });
});
