/** Contract: the API's version and that every public member is covered by this suite. */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createKineticApi } from "../../src/ui/extension-api/host.js";
import { KINETIC_API_VERSION } from "../../src/ui/extension-api/index.js";

/** Own keys of the API object, nested objects flattened to "project.get" and so on. */
function members(o: object, prefix = ""): string[] {
  return Object.entries(o).flatMap(([k, v]) =>
    typeof v === "object" && v !== null ? members(v, `${prefix}${k}.`) : [`${prefix}${k}`],
  );
}

describe("api.surface", () => {
  it("KINETIC_API_VERSION is 0.1.0", () => {
    expect(KINETIC_API_VERSION).toBe("0.1.0");
    expect(createKineticApi("x").apiVersion).toBe("0.1.0");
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
