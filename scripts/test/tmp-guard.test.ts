import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { basename, join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { throwTeardownFailures } from "./run-notes.mjs";
import { byPrefix, reapRuns, startRun, strays } from "./tmp-guard.ts";

describe("strays (what a test run left in its temp folder)", () => {
  it("lists every folder or file a test made and did not remove", () => {
    expect(strays(["docs-test-abc", "kinetic-crash-x", "f.txt"], () => false)).toEqual([
      "docs-test-abc",
      "kinetic-crash-x",
      "f.txt",
    ]);
  });
  it("ignores what tools leave (Chromium, the tsx cache) and an empty profile parent", () => {
    const names = [
      "scoped_dir123_456",
      ".org.chromium.Chromium.abc",
      "tsx-1000",
      "node-compile-cache",
      "kinetic-test-profiles",
    ];
    expect(strays(names, () => true)).toEqual([]);
    expect(strays(["kinetic-test-profiles"], () => false)).toEqual(["kinetic-test-profiles"]);
  });
  it("ignores Chromium's Windows temp files (<GUID>.tmp), and only that shape", () => {
    expect(strays(["8c9db1d5-d397-49bd-979d-db6aef6f90e0.tmp"], () => false)).toEqual([]);
    expect(strays(["my-test.tmp", "8c9db1d5.tmp"], () => false)).toEqual([
      "my-test.tmp",
      "8c9db1d5.tmp",
    ]);
  });
  it("ignores tsx's cache on Windows too, where it is named after the user, not the uid", () => {
    expect(strays([`tsx-${userInfo().username}`], () => true)).toEqual([]);
    expect(strays(["tsx-someone-else"], () => true)).toEqual(["tsx-someone-else"]);
  });
});

describe("byPrefix", () => {
  it("groups leftovers by their mkdtemp prefix", () => {
    expect(byPrefix(["docs-test-abc123", "docs-test-XYZ789", "kinetic-crash-q1w2e3"])).toBe(
      "docs-test-* x2, kinetic-crash-*",
    );
    expect(byPrefix(["kinetic-test-profiles"])).toBe("kinetic-test-profiles");
  });
});

describe("reapRuns (temp folders of killed test runs)", () => {
  const RUNS = join("/t", "kinetic-test-runs");
  type Run = { start?: string | null; refs?: boolean };
  function world(entries: Record<string, Run>, hasProc = true) {
    const removed: string[] = [];
    const refs = Object.entries(entries)
      .filter(([, r]) => r.refs)
      .map(([n]) => `TMPDIR=${join(RUNS, n)}`);
    const d = {
      hasProc,
      namespace: "42",
      self: 10,
      list: () => Object.keys(entries),
      start: (pid: number) => {
        const e = Object.entries(entries).find(([n]) => n.startsWith(`run-${pid}-`));
        return e?.[1].start ?? null;
      },
      liveRefs: () => refs,
      remove: (p: string) => void removed.push(basename(p)),
    };
    return { d, removed };
  }
  it("leaves legacy runs and other PID namespaces alone even without visible processes", () => {
    const w = world({ "run-5-100-ab12": {}, "run-6-101-n99-ab12": {}, "run-7-0-n42-cd34": {} });
    expect(reapRuns(RUNS, w.d)).toBe(0);
    expect(w.removed).toEqual([]);
  });
  it("does not reap when its own namespace is unknown", () => {
    const w = world({ "run-5-100-n42-ab12": {} });
    expect(reapRuns(RUNS, { ...w.d, namespace: null })).toBe(0);
  });
  it("removes a run whose process is gone and that no live process names", () => {
    const w = world({ "run-5-100-n42-ab12": { start: null } });
    expect(reapRuns(RUNS, w.d)).toBe(1);
    expect(w.removed).toEqual(["run-5-100-n42-ab12"]);
  });
  it("removes a run whose pid now belongs to another process (start time differs)", () => {
    const w = world({ "run-5-100-n42-ab12": { start: "999" } });
    expect(reapRuns(RUNS, w.d)).toBe(1);
  });
  it("keeps a run that is still going, or that a live process (Electron) still names", () => {
    const w = world({
      "run-5-100-n42-ab12": { start: "100" },
      "run-6-200-n42-cd34": { refs: true },
    });
    expect(reapRuns(RUNS, w.d)).toBe(0);
    expect(w.removed).toEqual([]);
  });
  it("keeps anything it cannot prove: odd names, its own run, no /proc", () => {
    const w = world({ "other-thing": {}, "run-10-1-n42-ab12": { start: null } });
    expect(reapRuns(RUNS, w.d)).toBe(0);
    expect(reapRuns("/t", world({ "run-5-100-n42-ab12": { start: null } }, false).d)).toBe(0);
  });
});

describe("vitest config", () => {
  it("guards every project's temp folder", () => {
    const config = readFileSync(join(__dirname, "../../vitest.config.ts"), "utf8");
    const projects = config.split("name:").length - 1;
    expect(projects).toBe(4);
    expect(config.split("scripts/test/tmp-guard.ts").length - 1).toBe(projects);
  });
});

describe("startRun (the setup and teardown themselves)", () => {
  const base = mkdtempSync(join(tmpdir(), "kinetic-guard-test-"));
  afterAll(() => rmSync(base, { recursive: true, force: true }));
  let n = 0;
  const fresh = () => {
    const b = join(base, String(n++));
    mkdirSync(b);
    return b;
  };

  it("gives the run its own folder as TMPDIR, TEMP and TMP, and restores them after", () => {
    const env: Record<string, string | undefined> = { TMPDIR: "/old", TEMP: undefined };
    const end = startRun(env, fresh());
    const dir = env.KINETIC_TEST_RUN_DIR as string;
    expect(dir).toMatch(/kinetic-test-runs[\\/]run-\d+-\d+-n(?:\d+|unknown)-\w+$/);
    expect(existsSync(dir)).toBe(true);
    for (const k of ["TMPDIR", "TEMP", "TMP"]) expect(env[k]).toBe(dir);
    end?.();
    expect(env.TMPDIR).toBe("/old");
    expect("TEMP" in env && env.TEMP !== undefined).toBe(false);
    expect(env.KINETIC_TEST_RUN_DIR).toBeUndefined();
    expect(existsSync(dir)).toBe(false);
  });
  it("a second setup in the same run (another project) does nothing", () => {
    const env: Record<string, string | undefined> = {};
    const b = fresh();
    const end = startRun(env, b);
    expect(startRun(env, b)).toBeUndefined();
    end?.();
  });
  it("fails the run on a leftover, naming it, and still removes the folder", () => {
    const env: Record<string, string | undefined> = {};
    const end = startRun(env, fresh());
    const dir = env.KINETIC_TEST_RUN_DIR as string;
    mkdirSync(join(dir, "docs-test-abc123"));
    // kept, and thrown by the teardown that runs last (teardown-done.ts), so the others still run
    expect(() => end?.()).not.toThrow();
    expect(throwTeardownFailures).toThrow(/left 1 temp folder.*docs-test-\*/);
    expect(existsSync(dir)).toBe(false);
  });
  it("a cleanup error does not hide the leak report", () => {
    const env: Record<string, string | undefined> = {};
    const end = startRun(env, fresh(), {
      remove: () => {
        throw new Error("EBUSY: resource busy");
      },
    });
    const dir = env.KINETIC_TEST_RUN_DIR as string;
    writeFileSync(join(dir, "kinetic-diag-q1w2e3"), "");
    // kept, and thrown by the teardown that runs last (teardown-done.ts), so the others still run
    expect(() => end?.()).not.toThrow();
    expect(throwTeardownFailures).toThrow(/left 1 temp folder.*kinetic-diag-\*[\s\S]*EBUSY/);
    rmSync(dir, { recursive: true, force: true });
  });
  it("refuses a parent folder that is a symlink", () => {
    const b = fresh();
    const target = join(b, "elsewhere");
    mkdirSync(target);
    symlinkSync(target, join(b, "kinetic-test-runs"));
    expect(() => startRun({}, b)).toThrow(/symlink/);
  });
  it("refuses a parent folder that belongs to another user", () => {
    expect(() => startRun({}, fresh(), { uid: 12345 })).toThrow(/another user/);
  });
});
