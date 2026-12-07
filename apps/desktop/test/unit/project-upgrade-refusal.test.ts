/**
 * When the text-preserving upgrade refuses (`upgrade-mismatch`), the first change to a version 1
 * project writes nothing at all, not even the backup, and is refused with a reason.
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EXAMPLE_SOURCE } from "../helpers/example.js";
import { realTempDir } from "../helpers/real-temp-dir.js";

vi.mock("@kinetic/project", async (importOriginal) => {
  const real = await importOriginal<typeof import("@kinetic/project")>();
  return {
    ...real,
    migrateText: () => ({
      problem: {
        severity: "error",
        code: "upgrade-mismatch",
        message: "Couldn't write the upgrade to format 2 (test)",
        path: [],
      },
    }),
  };
});

const { applyProjectOperation } = await import("../../src/main/project-write.js");

const V1 = readFileSync(join(EXAMPLE_SOURCE, "project.json"), "utf8");

const dirs: string[] = [];
afterEach(async () => {
  const { rmSync } = await import("node:fs");
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe("an upgrade that can't be written", () => {
  it("writes nothing, no backup either, and refuses the change with the reason", async () => {
    const dir = realTempDir("kinetic-upgrade-refusal-");
    dirs.push(dir);
    writeFileSync(join(dir, "project.json"), V1);
    const r = await applyProjectOperation(dir, {
      type: "setProjectPref",
      payload: { id: "test.prefs.flag", value: true },
    });
    expect(r).toEqual({
      problem: { key: "project.write.upgradeFailed" },
      reason: expect.stringContaining("Couldn't write the upgrade to format 2"),
    });
    expect(readFileSync(join(dir, "project.json"), "utf8")).toBe(V1);
    // `.kinetic` holds the write lock
    expect(readdirSync(dir).filter((n) => n !== ".kinetic")).toEqual(["project.json"]);
  });
});
