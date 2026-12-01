import { describe, expect, it } from "vitest";
import { CURRENT_SCHEMA_VERSION, migrate } from "../src/index.js";

describe("migrate", () => {
  it("passes current version through", () => {
    const j = { schemaVersion: 1, x: 1 };
    expect(CURRENT_SCHEMA_VERSION).toBe(1);
    expect(migrate(j)).toEqual({ json: j, fromVersion: 1 });
  });
  it("rejects newer versions", () => {
    const r = migrate({ schemaVersion: 2 });
    expect("problem" in r && r.problem.code).toBe("unsupported-version");
  });
  it("rejects missing or non-object input as schema", () => {
    for (const bad of [null, [], { a: 1 }, { schemaVersion: "1" }]) {
      const r = migrate(bad);
      expect("problem" in r && r.problem.code).toBe("schema");
    }
  });
});
