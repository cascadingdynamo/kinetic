import { describe, expect, it } from "vitest";
import { checkDocsTouched } from "../check-docs-touched.ts";
import { commit, DOC_MAP, sh, tempRepo } from "./helpers.ts";

function setup() {
  const root = tempRepo(
    {
      "docs/doc-map.json": DOC_MAP,
      "CLAUDE.md": "c\n",
      "README.md": "r\n",
      "package.json": "{}",
      "packages/engine/src/a.ts": "export {};\n",
    },
    true,
  );
  sh(root, "checkout", "-q", "-b", "feature");
  return root;
}

describe("checkDocsTouched", () => {
  it("fails when engine code changes without docs", () => {
    const root = setup();
    commit(root, { "packages/engine/src/a.ts": "export const a = 1;\n" }, "feat: a");
    const r = checkDocsTouched({ root, base: "main" });
    expect(r.ok).toBe(false);
    expect(r.failures.join("\n")).toContain("engine");
    expect(r.failures.join("\n")).toContain("Docs: unaffected");
  });

  it("passes when a mapped doc changed too", () => {
    const root = setup();
    commit(
      root,
      { "packages/engine/src/a.ts": "export const a = 1;\n", "CLAUDE.md": "c2\n" },
      "feat: a",
    );
    expect(checkDocsTouched({ root, base: "main" }).ok).toBe(true);
  });

  it("passes with a Docs: unaffected trailer that has a reason", () => {
    const root = setup();
    commit(
      root,
      { "packages/engine/src/a.ts": "export const a = 1;\n" },
      "refactor: rename\n\nDocs: unaffected — internal rename",
    );
    expect(checkDocsTouched({ root, base: "main" }).ok).toBe(true);
  });

  it("fails when the trailer has no reason", () => {
    const root = setup();
    commit(
      root,
      { "packages/engine/src/a.ts": "export const a = 1;\n" },
      "refactor: rename\n\nDocs: unaffected —",
    );
    expect(checkDocsTouched({ root, base: "main" }).ok).toBe(false);
  });

  it.each([
    ["a following trailer line", "Docs: unaffected —\n\nCo-Authored-By: C <a@b>"],
    ["a following list line", "Docs: unaffected\n- foo"],
  ])("fails when the reason is empty with %s", (_n, trailer) => {
    const root = setup();
    commit(
      root,
      { "packages/engine/src/a.ts": "export const a = 1;\n" },
      `refactor: r\n\n${trailer}\n`,
    );
    expect(checkDocsTouched({ root, base: "main" }).ok).toBe(false);
  });

  it("passes for docs-only and test-only changes", () => {
    const root = setup();
    commit(root, { "docs/guide/x.md": "x\n", "packages/engine/src/a.test.ts": "x\n" }, "docs: x");
    expect(checkDocsTouched({ root, base: "main" }).ok).toBe(true);
  });
});
