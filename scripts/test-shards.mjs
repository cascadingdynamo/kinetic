// Splits the integration test files into shards of about equal run time (issue #179), and checks
// wall time and stale per-file estimates. vitest's own --shard splits by file count, which
// piled the heavy files into one shard until it hit the job timeout.
//
// The run times live in scripts/integration-durations.json (seconds per file, from slow-disk CI
// runs). A file missing from it counts as the average of the listed ones.
//
//   node scripts/test-integration.mjs --balanced-shard=2/4     run shard 2 of 4
//   node scripts/test-shards.mjs guard --started <epoch s> --timeout-min 30 [--tests-started <epoch s>]
//                                                              CI: warn above 75%, fail above 90%
//   node scripts/test-shards.mjs refresh <vitest json>... | --run <CI run id>
//                                                              rewrite the list from measured runs
// See docs/guide/app-shell.md.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { isMain } from "./is-main.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
export const DURATIONS_FILE = join(HERE, "integration-durations.json");
export const INTEGRATION_DIR = "apps/desktop/test/integration";
export const WARN_AT = 0.75;

/**
 * The integration runner's passes (#297, scripts/test-integration.mjs planPasses): this variable
 * names the pass, and vitest.config.ts gives the integration project that pass's files. Files
 * named `*.alone.test.ts` (frame ceilings) run with no other test app open: `together` leaves
 * them out, `alone` holds only them; without the variable (a run not started by the runner) the
 * project holds every file. vitest matches the run's filters within those files itself.
 */
export const PASS_VAR = "KINETIC_INTEGRATION_PASS";
export const ALONE_SUFFIX = ".alone.test.ts";

/** The integration project's { include, exclude } globs for `pass` (PASS_VAR). Pure. */
export function integrationFiles(pass) {
  if (pass === "alone") return { include: [`${INTEGRATION_DIR}/**/*${ALONE_SUFFIX}`], exclude: [] };
  return {
    include: [`${INTEGRATION_DIR}/**/*.test.ts`],
    exclude: pass === "together" ? [`**/*${ALONE_SUFFIX}`] : [],
  };
}
export const FAIL_AT = 0.9;
/** Seconds of setup that count towards FAIL_AT: a normal setup takes 20 to 45. */
export const SETUP_COUNTED = 60;

/** Seconds the list gives `file`; a file not in it counts as the average of those that are. */
export function fileSeconds(file, durations) {
  const known = Object.values(durations);
  if (file in durations) return durations[file];
  return known.length ? known.reduce((s, n) => s + n, 0) / known.length : 1;
}

/**
 * Splits `files` into `count` shards by greedy longest-first: each file, heaviest first, goes to
 * the lightest shard so far. Deterministic: ties break by name and by shard index, and the input
 * order does not matter. Returns `count` arrays; every file is in exactly one.
 */
export function splitShards(files, durations, count) {
  if (!Number.isInteger(count) || count < 1) throw new Error(`bad shard count: ${count}`);
  // the average comes from the files that exist, so a stale entry cannot skew it
  const listed = Object.fromEntries(
    files.filter((f) => f in durations).map((f) => [f, durations[f]]),
  );
  const weight = (f) => fileSeconds(f, listed);
  const order = [...new Set(files)].sort((a, b) => weight(b) - weight(a) || (a < b ? -1 : 1));
  const shards = Array.from({ length: count }, () => ({ files: [], sum: 0 }));
  for (const f of order) {
    let lightest = shards[0];
    for (const s of shards) if (s.sum < lightest.sum) lightest = s;
    lightest.files.push(f);
    lightest.sum += weight(f);
  }
  return shards.map((s) => s.files);
}

/** The files of shard `index` (1-based) of `count`. */
export function shardFiles(files, durations, index, count) {
  if (!Number.isInteger(index) || index < 1 || index > count) {
    throw new Error(`shard ${index} is outside 1..${count}`);
  }
  return splitShards(files, durations, count)[index - 1];
}

/**
 * Replaces a `--balanced-shard=I/N` argument by the vitest file filters of that shard (each is
 * `<dir>/<file>`, which only matches that file), other arguments kept in place.
 */
export function expandBalancedShard(args, files, durations, dir) {
  const out = [];
  for (const a of args) {
    if (!a.startsWith("--balanced-shard")) out.push(a);
    else for (const f of shardOfFlag(a, files, durations)) out.push(`${dir}/${f}`);
  }
  return out;
}

/**
 * The files a run's `--balanced-shard=I/N` gives it (the runner's own choice, not a filter of the
 * user's), or null when the arguments have none.
 */
export function balancedShard(args, files, durations) {
  const flag = args.find((a) => a.startsWith("--balanced-shard"));
  return flag ? shardOfFlag(flag, files, durations) : null;
}

function shardOfFlag(a, files, durations) {
  const m = /^--balanced-shard=(\d+)\/(\d+)$/.exec(a);
  if (!m) throw new Error(`bad ${a}: expected --balanced-shard=<index>/<count>`);
  const [index, count] = [Number(m[1]), Number(m[2])];
  if (index < 1 || index > count)
    throw new Error(`bad ${a}: --balanced-shard needs 1 <= index <= count`);
  return shardFiles(files, durations, index, count);
}

/**
 * The integration test files (`*.test.ts`) under the folder, as paths relative to it with `/`
 * (vitest's include is recursive, so a test in a subfolder is a test file too).
 */
export function listIntegrationFiles(root = join(HERE, "..")) {
  const base = join(root, INTEGRATION_DIR);
  return readdirSync(base, { recursive: true })
    .map((f) => String(f).split("\\").join("/"))
    .filter((f) => f.endsWith(".test.ts"))
    .sort();
}

export function readDurations(file = DURATIONS_FILE) {
  return JSON.parse(readFileSync(file, "utf8")).files;
}

/**
 * What the CI guard says about a shard that took `seconds` of a `timeoutMin`-minute job,
 * `setupSeconds` of them before its tests. A slow package install says nothing about the shards,
 * so setup past SETUP_COUNTED can warn but not fail.
 */
export function guardVerdict(seconds, timeoutMin, setupSeconds = 0) {
  const limit = timeoutMin * 60;
  const pct = Math.round((seconds / limit) * 100);
  const slowSetup = Math.max(0, setupSeconds - SETUP_COUNTED);
  const setup = slowSetup ? `, with ${Math.round(setupSeconds)} s of setup before its tests` : "";
  const text = `this job took ${Math.round(seconds)} s, ${pct}% of the ${timeoutMin}-minute job timeout${setup}`;
  if (seconds - slowSetup > limit * FAIL_AT) {
    return {
      level: "fail",
      message: `::error::${text} (limit ${FAIL_AT * 100}%). Rebalance the shards (npm run test:integration:durations, see docs/guide/app-shell.md) or add a shard.`,
    };
  }
  if (seconds > limit * WARN_AT) {
    return {
      level: "warn",
      message: `::warning::${text} (warning above ${WARN_AT * 100}%). Rebalance the shards or add a shard before it reaches ${FAIL_AT * 100}%.`,
    };
  }
  return { level: "ok", message: `${text}: fine` };
}

/** A slow file matters only when both the ratio and the extra time are large (#313). */
export function staleTimings(durations, measured) {
  const notes = [];
  for (const [file, ms] of Object.entries(measured)) {
    const listed = durations[file];
    const seconds = ms / 1000;
    if (!(seconds > 2 * listed && seconds - listed > 120)) continue;
    const fail = seconds > 4 * listed;
    notes.push({
      level: fail ? "fail" : "warn",
      message: `::${fail ? "error" : "warning"}::${file} took ${Math.round(ms) / 1000} s, listed at ${listed} s. Refresh with npm run test:integration:durations -- --run <CI run id>.`,
    });
  }
  return notes;
}

/**
 * The list after a measured run: `measured` is milliseconds per file name. Measured files
 * replace their entry (whole seconds), the rest stay. With `existing` (the files there are now),
 * entries of files that are gone are dropped. Keys come out sorted.
 */
export function mergeDurations(old, measured, existing) {
  const out = { ...old };
  for (const [f, ms] of Object.entries(measured)) out[f] = Math.max(1, Math.round(ms / 1000));
  const keep = existing ? new Set(existing) : null;
  return Object.fromEntries(
    Object.entries(out)
      .filter(([f]) => !keep || keep.has(f))
      .sort(([a], [b]) => (a < b ? -1 : 1)),
  );
}

/** Milliseconds per file name from a vitest JSON report (--reporter=json). */
export function measuredFromReport(report) {
  const out = {};
  for (const r of report.testResults ?? []) {
    if (typeof r?.name !== "string" || !r.name.endsWith(".test.ts")) continue;
    if (!Number.isFinite(r.startTime) || !Number.isFinite(r.endTime) || r.startTime < 0) continue;
    if (!(r.endTime > r.startTime)) continue;
    const at = r.name.split("\\").join("/").indexOf(`${INTEGRATION_DIR}/`);
    if (at < 0) continue;
    out[
      r.name
        .split("\\")
        .join("/")
        .slice(at + INTEGRATION_DIR.length + 1)
    ] = r.endTime - r.startTime;
  }
  return out;
}

function readTimings(path) {
  return measuredFromReport(JSON.parse(readFileSync(path, "utf8")));
}

function main(argv) {
  const [cmd, ...rest] = argv;
  if (cmd === "guard") {
    const get = (k) => rest[rest.indexOf(k) + 1];
    const started = Number(get("--started"));
    const timeoutMin = Number(get("--timeout-min"));
    // empty when the job failed before its tests: then every second counts
    const testsStarted = Number(get("--tests-started")) || started;
    if (!started || !timeoutMin) {
      console.error(
        "usage: test-shards.mjs guard --started <epoch seconds> --timeout-min <n> [--tests-started <epoch seconds>]",
      );
      return 2;
    }
    const notes = [guardVerdict(Date.now() / 1000 - started, timeoutMin, testsStarted - started)];
    const durations = readDurations();
    for (const path of ["integration-timing.json", "integration-timing.alone.json"]) {
      let measured;
      try {
        measured = readTimings(path);
      } catch (error) {
        if (error.code !== "ENOENT") console.log(`::warning::Cannot read timings from ${path}.`);
        continue;
      }
      notes.push(...staleTimings(durations, measured));
    }
    for (const note of notes) console.log(note.message);
    return notes.some((note) => note.level === "fail") ? 1 : 0;
  }
  if (cmd === "refresh") {
    let paths = rest;
    let tmp;
    const run = rest.indexOf("--run");
    if (run >= 0) {
      tmp = mkdtempSync(join(tmpdir(), "kinetic-timing-"));
      execFileSync(
        "gh",
        ["run", "download", rest[run + 1], "--pattern", "integration-timing-*", "--dir", tmp],
        { stdio: "inherit" },
      );
      paths = readdirSync(tmp, { recursive: true })
        .filter((f) => String(f).endsWith(".json"))
        .map((f) => join(tmp, String(f)));
    }
    try {
      if (!paths.length) {
        console.error("no vitest JSON reports given (a path, or --run <CI run id>)");
        return 2;
      }
      const measured = {};
      for (const p of paths) Object.assign(measured, readTimings(p));
      const doc = JSON.parse(readFileSync(DURATIONS_FILE, "utf8"));
      doc.files = mergeDurations(doc.files, measured, listIntegrationFiles());
      writeFileSync(DURATIONS_FILE, `${JSON.stringify(doc, null, 2)}\n`);
      console.log(`updated ${Object.keys(measured).length} file(s) in ${DURATIONS_FILE}`);
      return 0;
    } finally {
      if (tmp) rmSync(tmp, { recursive: true, force: true });
    }
  }
  console.error("usage: test-shards.mjs guard|refresh ...");
  return 2;
}

if (isMain(import.meta.url)) process.exit(main(process.argv.slice(2)));
