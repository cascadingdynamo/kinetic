import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { byPrefix, reapRuns, strays } from "./tmp-guard.ts";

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
  type Run = { start?: string | null; refs?: boolean };
  function world(entries: Record<string, Run>, hasProc = true) {
    const removed: string[] = [];
    const refs = Object.entries(entries)
      .filter(([, r]) => r.refs)
      .map(([n]) => `TMPDIR=/t/kinetic-test-runs/${n}`);
    const d = {
      hasProc,
      self: 10,
      list: () => Object.keys(entries),
      start: (pid: number) => {
        const e = Object.entries(entries).find(([n]) => n.startsWith(`run-${pid}-`));
        return e?.[1].start ?? null;
      },
      liveRefs: () => refs,
      remove: (p: string) => void removed.push(p.split("/").pop() as string),
    };
    return { d, removed };
  }
  it("removes a run whose process is gone and that no live process names", () => {
    const w = world({ "run-5-100-ab12": { start: null } });
    expect(reapRuns("/t/kinetic-test-runs", w.d)).toBe(1);
    expect(w.removed).toEqual(["run-5-100-ab12"]);
  });
  it("removes a run whose pid now belongs to another process (start time differs)", () => {
    const w = world({ "run-5-100-ab12": { start: "999" } });
    expect(reapRuns("/t/kinetic-test-runs", w.d)).toBe(1);
  });
  it("keeps a run that is still going, or that a live process (Electron) still names", () => {
    const w = world({ "run-5-100-ab12": { start: "100" }, "run-6-200-cd34": { refs: true } });
    expect(reapRuns("/t/kinetic-test-runs", w.d)).toBe(0);
    expect(w.removed).toEqual([]);
  });
  it("keeps anything it cannot prove: odd names, its own run, no /proc", () => {
    const w = world({ "other-thing": {}, "run-10-1-ab12": { start: null } });
    expect(reapRuns("/t/kinetic-test-runs", w.d)).toBe(0);
    expect(reapRuns("/t", world({ "run-5-100-ab12": { start: null } }, false).d)).toBe(0);
  });
});

describe("vitest config", () => {
  it("guards every project's temp folder", () => {
    const config = readFileSync(join(__dirname, "../../vitest.config.ts"), "utf8");
    const projects = config.split("name:").length - 1;
    expect(projects).toBe(3);
    expect(config.split("scripts/test/tmp-guard.ts").length - 1).toBe(projects);
  });
});
