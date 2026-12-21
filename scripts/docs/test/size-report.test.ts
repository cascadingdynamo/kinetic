import { describe, expect, it } from "vitest";
import { sizeReport } from "../size-report.ts";
import { commit, DOC_MAP, sh, tempRepo } from "./helpers.ts";

describe("sizeReport", () => {
  // 14 real git commits: seconds of work, more on a busy machine
  it("includes the delta column and lists stale docs with their commit count", {
    timeout: 60_000,
  }, () => {
    const root = tempRepo(
      {
        "docs/doc-map.json": DOC_MAP,
        "CLAUDE.md": "a\nb\n",
        "README.md": "r\n",
        "package.json": "{}",
        "packages/engine/src/a.ts": "export {};\n",
      },
      true,
    );
    sh(root, "checkout", "-q", "-b", "feature");
    commit(root, { "CLAUDE.md": "a\nb\nc\nd\n" }, "docs: grow");
    for (let i = 0; i < 12; i++) {
      commit(root, { "packages/engine/src/a.ts": `export const a = ${i};\n` }, `feat: ${i}`);
    }
    const out = sizeReport({ root, base: "main" });
    expect(out).toContain("| Delta |");
    expect(out).toMatch(/CLAUDE\.md \| 4 \| 2 \| \+2/);
    expect(out).toMatch(/Stale.*\n[\s\S]*CLAUDE\.md[^\n]*12/);
  });

  it("counts merges on the base since the last Perspective Review's commit", {
    timeout: 60_000,
  }, () => {
    const root = tempRepo({ "README.md": "r\n" }, true);
    const reviewed = sh(root, "rev-parse", "HEAD").trim();
    const user = ["-c", "user.email=t@example.invalid", "-c", "user.name=t"];
    for (const n of [1, 2]) {
      sh(root, "checkout", "-q", "-b", `pr${n}`);
      commit(root, { [`f${n}.md`]: "x\n" }, `docs: ${n}`);
      sh(root, "checkout", "-q", "main");
      sh(root, ...user, "merge", "-q", "--no-ff", "-m", `Merge ${n}`, `pr${n}`);
    }
    const doc = `Last review commit: \`${reviewed}\`\n`;
    commit(root, { "docs/development/perspective-reviews.md": doc }, "docs: record");
    expect(sizeReport({ root, base: "main" })).toMatch(/Perspective Reviews: 2 merged PRs/);
  });

  it("never throws, even without a valid base", () => {
    const root = tempRepo({ "README.md": "r\n" });
    expect(() => sizeReport({ root, base: "nope" })).not.toThrow();
  });
});
