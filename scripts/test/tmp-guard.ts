/**
 * Vitest global setup for every project: each test run gets its own temp folder, and a test
 * that leaves anything in it fails the run.
 *
 * Why: tests made folders with mkdtemp and never removed them (tens of thousands of docs-test-*
 * folders filled /tmp). The run's folder (`<tmp>/kinetic-test-runs/run-<pid>-<start>-n<namespace>-<id>`)
 * becomes TMPDIR (TEMP, TMP) for the test processes, so `os.tmpdir()` points there, whatever
 * prefix a test uses. Being per run, it is not fooled by other worktrees testing at the same time.
 * At the end the folder is always removed; what a test left in it is reported as an error.
 * Folders of runs that were killed (no teardown) are removed by a later run once proven stale.
 */
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readlinkSync,
  rmSync,
} from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
// @ts-expect-error plain .mjs script
import { liveRefs, procStart } from "../test-integration.mjs";
import { failTeardown } from "./run-notes.mjs";

export const RUNS_DIR_NAME = "kinetic-test-runs";
/** tsx names its cache tsx-<uid>, or tsx-<user name> where there are no uids (Windows). */
const tsxUser = (() => {
  try {
    return userInfo().username;
  } catch {
    return null;
  }
})();
/** Left by tools, not our code (Chromium, the tsx and Node compile caches); go with the folder. */
const THIRD_PARTY = [
  /^scoped_dir/,
  /^\.org\.chromium\./,
  /^\.com\.google\.Chrome/,
  // Chromium on Windows (base::CreateTemporaryFileInDir): a file an Electron left mid-write
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.tmp$/i,
  /^tsx-\d+$/,
  ...(tsxUser ? [new RegExp(`^tsx-${tsxUser.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`)] : []),
  /^node-compile-cache$/,
];

/** The entries a run left behind that are ours to fix. `isEmptyDir` asks about one entry. */
export function strays(names: string[], isEmptyDir: (name: string) => boolean): string[] {
  return names.filter((n) => {
    if (THIRD_PARTY.some((re) => re.test(n))) return false;
    // the app harness's profile parent (app-harness.ts) may stay, empty
    if (n === "kinetic-test-profiles" && isEmptyDir(n)) return false;
    return true;
  });
}

type RunDeps = {
  hasProc: boolean;
  namespace: string | null;
  self: number;
  list: (dir: string) => string[];
  start: (pid: number) => string | null;
  liveRefs: () => string[];
  remove: (path: string) => void;
};

/** A shared temp root can span processes that cannot see one another in /proc (#346).
    Only a run in our own PID namespace can be proven dead from here. */
function pidNamespace(): string | null {
  try {
    // A container can inherit a parent namespace's /proc mount.
    if (readlinkSync("/proc/self") !== String(process.pid)) return null;
    return /^pid:\[(\d+)\]$/.exec(readlinkSync("/proc/self/ns/pid"))?.[1] ?? null;
  } catch {
    return null;
  }
}

const realDeps = (): RunDeps => ({
  hasProc: existsSync("/proc/self/stat"),
  namespace: pidNamespace(),
  self: process.pid,
  list: (dir) => readdirSync(dir),
  start: procStart,
  liveRefs,
  remove: (p) => rmSync(p, { recursive: true, force: true }),
});

/**
 * Removes the folders of killed runs in `parent`. Like reapStale it acts only on proof: the
 * run's process (pid and start time in the name) is gone, and no live process names the folder
 * in its command line or environment (an orphaned Electron has it as TMPDIR). No /proc: nothing.
 */
export function reapRuns(parent: string, d: RunDeps = realDeps()): number {
  if (!d.hasProc || !d.namespace) return 0;
  let refs: string[];
  let names: string[];
  try {
    names = d.list(parent);
    refs = d.liveRefs();
  } catch {
    return 0;
  }
  let removed = 0;
  for (const name of names) {
    const m = /^run-(\d+)-(\d+)-n(\d+)-\w+$/.exec(name);
    if (!m || m[2] === "0" || m[3] !== d.namespace) continue;
    const pid = Number(m[1]);
    if (pid === d.self || d.start(pid) === m[2]) continue;
    const path = join(parent, name);
    if (refs.some((r) => r.includes(path))) continue;
    d.remove(path);
    removed++;
  }
  return removed;
}

/** "docs-test-* x3, a.txt": names grouped by their mkdtemp prefix (the random 6 dropped). */
export function byPrefix(names: string[]): string {
  const counts = new Map<string, number>();
  for (const n of names) {
    const key = n.replace(/(?<=[-_.])[A-Za-z0-9]{6}$/, "*");
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts].map(([k, c]) => (c > 1 ? `${k} x${c}` : k)).join(", ");
}

const ENV_KEYS = ["TMPDIR", "TEMP", "TMP"] as const;

type Env = Record<string, string | undefined>;

/**
 * Starts a guarded run in `env` (process.env for real): makes the run's folder under
 * `<base>/kinetic-test-runs` and points TMPDIR, TEMP and TMP at it. Returns the teardown, or
 * undefined when this run already has its folder (several projects, a nested vitest). The
 * parent must be our own real folder: on a shared /tmp another user could make it first.
 */
export function startRun(
  env: Env,
  base: string,
  o: { remove?: (p: string) => void; uid?: number } = {},
): (() => void) | undefined {
  if (env.KINETIC_TEST_RUN_DIR) return undefined;
  const remove = o.remove ?? ((p: string) => rmSync(p, { recursive: true, force: true }));
  const uid = "uid" in o ? o.uid : process.getuid?.();
  const parent = join(base, RUNS_DIR_NAME);
  mkdirSync(parent, { recursive: true, mode: 0o700 });
  const st = lstatSync(parent);
  if (st.isSymbolicLink() || !st.isDirectory())
    throw new Error(`refusing ${parent} as the test runs' temp folder: it is a symlink`);
  if (uid !== undefined && st.uid !== uid)
    throw new Error(`refusing ${parent} as the test runs' temp folder: it belongs to another user`);
  try {
    reapRuns(parent);
  } catch {}
  const start = procStart(process.pid) ?? "0";
  const dir = mkdtempSync(
    join(parent, `run-${process.pid}-${start}-n${pidNamespace() ?? "unknown"}-`),
  );
  const saved = Object.fromEntries(ENV_KEYS.map((k) => [k, env[k]]));
  for (const k of ENV_KEYS) env[k] = dir;
  env.KINETIC_TEST_RUN_DIR = dir;
  return () => {
    for (const k of ENV_KEYS) {
      if (saved[k] === undefined) delete env[k];
      else env[k] = saved[k];
    }
    delete env.KINETIC_TEST_RUN_DIR;
    const problems: string[] = [];
    try {
      const left = strays(readdirSync(dir), (n) => {
        try {
          return readdirSync(join(dir, n)).length === 0;
        } catch {
          return false;
        }
      });
      if (left.length)
        problems.push(
          `tests left ${left.length} temp folder(s) or file(s) behind; remove them in the test ` +
            `(try/finally, afterEach or afterAll): ${byPrefix(left)}`,
        );
    } catch (e) {
      problems.push(`could not list the run's temp folder ${dir}: ${(e as Error).message}`);
    }
    // a failed removal (EBUSY on Windows while Electron holds a file) is reported after the
    // leak report, never instead of it
    try {
      remove(dir);
    } catch (e) {
      problems.push(`could not remove the run's temp folder ${dir}: ${(e as Error).message}`);
    }
    if (problems.length) failTeardown(problems.join("\n"));
  };
}

export default function setup(): (() => void) | undefined {
  return startRun(process.env, tmpdir());
}
