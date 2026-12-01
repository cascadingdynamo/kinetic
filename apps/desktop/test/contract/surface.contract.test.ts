/** Contract: the API's version and that every public member is covered by this suite. */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createKineticApi } from "../../src/ui/extension-api/host.js";
import { KINETIC_API_VERSION } from "../../src/ui/extension-api/index.js";
import {
  apiSurface,
  apiVersion,
  compareSemver,
  INDEX_PATH,
  releaseCheck,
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
    const r = releaseCheck(repoRoot);
    if (r.before === "") ctx.skip(`index.ts did not exist at ${r.tag}`);
    if (r.changed) {
      expect(
        compareSemver(apiVersion(r.now), apiVersion(r.before)),
        `The public API changed since ${r.tag}: bump KINETIC_API_VERSION above ${apiVersion(r.before)}.`,
      ).toBe(1);
    }
    expect(compareSemver(apiVersion(r.now), apiVersion(r.before))).toBeGreaterThanOrEqual(0);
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
