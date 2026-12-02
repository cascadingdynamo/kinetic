import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { checkRoadmapTouched } from "../check-roadmap-touched.ts";
import { commit, isolatedGitEnv, sh, tempRepo } from "./helpers.ts";

const SCRIPT = fileURLToPath(new URL("../check-roadmap-touched.ts", import.meta.url));
const REPO = fileURLToPath(new URL("../../../", import.meta.url));

function setup() {
  const root = tempRepo(
    {
      "ROADMAP.md": "r\n",
      "docs/superpowers/plans/old.md": "p\n",
      "packages/engine/src/a.ts": "export {};\n",
    },
    true,
  );
  sh(root, "checkout", "-q", "-b", "feature");
  return root;
}

const code = { "packages/engine/src/a.ts": "export const a = 1;\n" };

describe("checkRoadmapTouched", () => {
  it("passes when nothing closes an issue or adds a plan", () => {
    const root = setup();
    commit(root, code, "feat: a\n\nPart of #8");
    const r = checkRoadmapTouched({ root, base: "main" });
    expect(r.ok).toBe(true);
    expect(r.reasons).toEqual([]);
  });

  it.each([
    ["a commit says Closes", "feat: a\n\nCloses #12", ""],
    ["a commit says fixes", "fix: a\n\nfixes #3", ""],
    ["the PR body says Fixes", "feat: a", "Some text.\n\nFixes #40"],
    ["the PR body says Resolves", "feat: a", "Resolves #9"],
    ["a colon and no space", "feat: a\n\nCloses:#12", ""],
    ["another repo's issue", "feat: a\n\nCloses cascadingdynamo/kinetic#12", ""],
    ["an issue URL", "feat: a", "Fixes https://github.com/cascadingdynamo/kinetic/issues/12"],
  ])("fails when %s and the roadmap did not change", (_n, message, prBody) => {
    const root = setup();
    commit(root, code, message);
    const r = checkRoadmapTouched({ root, base: "main", prBody });
    expect(r.ok).toBe(false);
    expect(r.failures.join("\n")).toContain("Roadmap: unaffected");
  });

  it.each([
    ["Part of in the PR body", "Part of #8"],
    ["a keyword inside a longer word", "prefix #12, suffix #3, unclosed #4"],
    ["a keyword with no issue number", "Fixes the race in #-less text"],
  ])("passes for %s", (_n, prBody) => {
    const root = setup();
    commit(root, code, "feat: a");
    expect(checkRoadmapTouched({ root, base: "main", prBody }).ok).toBe(true);
  });

  it("fails when a plan is added", () => {
    const root = setup();
    commit(root, { "docs/superpowers/plans/new.md": "n\n" }, "docs: plan");
    const r = checkRoadmapTouched({ root, base: "main" });
    expect(r.ok).toBe(false);
    expect(r.reasons.join()).toContain("docs/superpowers/plans/new.md");
  });

  it("fails when a plan is moved to the archive", () => {
    const root = setup();
    mkdirSync(join(root, "docs/archive/v0.1.0"), { recursive: true });
    sh(root, "mv", "docs/superpowers/plans/old.md", "docs/archive/v0.1.0/old.md");
    commit(root, {}, "docs: archive");
    const r = checkRoadmapTouched({ root, base: "main" });
    expect(r.ok).toBe(false);
    expect(r.reasons.join()).toContain("docs/archive/v0.1.0/old.md");
  });

  it("fails when a plan is moved out of the plans folder", () => {
    const root = setup();
    mkdirSync(join(root, "docs/other"), { recursive: true });
    sh(root, "mv", "docs/superpowers/plans/old.md", "docs/other/old.md");
    commit(root, {}, "docs: move");
    const r = checkRoadmapTouched({ root, base: "main" });
    expect(r.ok).toBe(false);
    expect(r.reasons.join()).toContain("docs/superpowers/plans/old.md");
  });

  it("passes when an existing plan is only edited", () => {
    const root = setup();
    commit(root, { "docs/superpowers/plans/old.md": "p2\n" }, "docs: tick a step");
    expect(checkRoadmapTouched({ root, base: "main" }).ok).toBe(true);
  });

  it("passes when the roadmap changed too", () => {
    const root = setup();
    commit(root, { ...code, "ROADMAP.md": "r2\n" }, "feat: a\n\nCloses #12");
    expect(checkRoadmapTouched({ root, base: "main" }).ok).toBe(true);
  });

  it("passes with a Roadmap: unaffected trailer that has a reason", () => {
    const root = setup();
    commit(
      root,
      code,
      "fix: a\n\nCloses #37\n\nRoadmap: unaffected — a follow-up not on the roadmap",
    );
    expect(checkRoadmapTouched({ root, base: "main" }).ok).toBe(true);
  });

  it.each([
    ["no reason", "Roadmap: unaffected —"],
    ["no dash", "Roadmap: unaffected"],
  ])("fails when the trailer has %s", (_n, trailer) => {
    const root = setup();
    commit(root, code, `fix: a\n\nCloses #37\n\n${trailer}\n`);
    expect(checkRoadmapTouched({ root, base: "main" }).ok).toBe(false);
  });

  it("does not count a Docs: unaffected trailer", () => {
    const root = setup();
    commit(root, code, "fix: a\n\nCloses #37\n\nDocs: unaffected — internal");
    expect(checkRoadmapTouched({ root, base: "main" }).ok).toBe(false);
  });
});

describe("check-roadmap-touched CLI", () => {
  const run = (root: string, args: string[], prBody?: string) => {
    const env = { ...isolatedGitEnv(root), PR_BODY: prBody ?? "" };
    try {
      execFileSync(process.execPath, [SCRIPT, ...args], { cwd: root, env, stdio: "pipe" });
      return 0;
    } catch (e) {
      return (e as { status: number }).status;
    }
  };

  it("reads the PR body from PR_BODY and exits 1 when the roadmap did not change", () => {
    const root = setup();
    commit(root, code, "feat: a");
    expect(run(root, ["--base", "main"], "")).toBe(0);
    expect(run(root, ["--base", "main"], "Closes #12")).toBe(1);
  });

  it("exits 2 without --base and non-zero for a base that does not exist", () => {
    const root = setup();
    expect(run(root, [])).toBe(2);
    expect(run(root, ["--base", "no-such-ref"])).not.toBe(0);
  });
});

describe("the roadmap in the doc map", () => {
  it("is in its own area with no code, so it never satisfies another area's doc-touch rule", () => {
    const map = JSON.parse(readFileSync(join(REPO, "docs/doc-map.json"), "utf8")) as {
      areas: { name: string; code: string[]; docs: string[] }[];
    };
    const holders = map.areas.filter((a) => a.docs.includes("ROADMAP.md"));
    expect(holders.map((a) => a.name)).toEqual(["roadmap"]);
    expect(holders[0]?.code).toEqual([]);
  });
});
