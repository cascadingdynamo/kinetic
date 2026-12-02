import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkRoadmapTouched } from "../check-roadmap-touched.ts";
import { commit, sh, tempRepo } from "./helpers.ts";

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
  ])("fails when %s and the roadmap did not change", (_n, message, prBody) => {
    const root = setup();
    commit(root, code, message);
    const r = checkRoadmapTouched({ root, base: "main", prBody });
    expect(r.ok).toBe(false);
    expect(r.failures.join("\n")).toContain("Roadmap: unaffected");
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
