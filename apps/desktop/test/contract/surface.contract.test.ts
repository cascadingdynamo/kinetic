/** Contract: the API's version and that every public member is covered by this suite. */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createKineticApi } from "../../src/ui/extension-api/host.js";
import { KINETIC_API_VERSION } from "../../src/ui/extension-api/index.js";
import {
  apiSurface,
  assertReleaseBump,
  INDEX_PATH,
  repoRoot,
  SNAPSHOT_PATH,
} from "./api-surface.js";

/** Own keys of the API object, nested objects flattened to "project.get" and so on. */
function members(o: object, prefix = ""): string[] {
  return Object.entries(o).flatMap(([k, v]) =>
    typeof v === "object" && v !== null ? members(v, `${prefix}${k}.`) : [`${prefix}${k}`],
  );
}

describe("api.surface", () => {
  it("the host reports KINETIC_API_VERSION", () => {
    expect(createKineticApi("x").apiVersion).toBe(KINETIC_API_VERSION);
    // 0.4.0 shipped settings and strings (plan Task 14); 0.4.1 adds ProjectSnapshot.readOnly;
    // 0.5.0 adds app.facts (ADR 0012); 0.6.0 adds project.unsaved (plan Task 20, released in
    // v0.21.0); 0.7.0 adds editing (M3 Task 30): project.applyOperations, a frozen
    // ProjectSnapshot with clips, selection, registerInspectorSection and words; 0.8.0 adds the
    // suggestion severity, checks.counts().suggestions (M3 Task 41) and ApiCheckSource.titleOf
    // (M3 Task 40); 0.9.0 adds app.facts.windowPlace (ADR 0016)
    expect(KINETIC_API_VERSION).toBe("0.9.0");
  });

  it("the committed surface snapshot matches index.ts", () => {
    const now = apiSurface(readFileSync(join(repoRoot, INDEX_PATH), "utf8"));
    const committed = existsSync(SNAPSHOT_PATH) ? readFileSync(SNAPSHOT_PATH, "utf8") : "";
    expect(
      now,
      "The public API changed. Run npm run api:snapshot, bump KINETIC_API_VERSION (semver; while 0.x a minor may break) and add a contract test.",
    ).toBe(committed);
  });

  it("a surface change since the last release bumps KINETIC_API_VERSION", (ctx) => {
    const r = assertReleaseBump(repoRoot);
    if (r.skipped) ctx.skip(r.skipped);
  });

  it('every public member has a describe("api.<member>") in the contract suite', () => {
    const dir = import.meta.dirname;
    const suite = readdirSync(dir)
      .filter((f) => f.endsWith(".contract.test.ts"))
      .map((f) => readFileSync(join(dir, f), "utf8"))
      .join("\n");
    const list = members(createKineticApi("x")).filter((m) => m !== "apiVersion" && m !== "owner");
    expect(list).toContain("project.get");
    const missing = list.filter((m) => !suite.includes(`describe("api.${m}"`));
    expect(missing).toEqual([]);
  });
});
