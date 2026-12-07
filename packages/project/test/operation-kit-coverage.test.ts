/**
 * Every registered operation runs through the operation kit (plan redo-better #3), so none can
 * skip its apply, refuse and undo tests: a test file must call `describeOperation(<op>, ...)`
 * with the operation's exported object, named as its type.
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { operationTypes } from "../src/index.js";

const here = dirname(fileURLToPath(import.meta.url));

describe("the operation kit", () => {
  it("covers every registered operation", () => {
    const described = new Set<string>();
    for (const f of readdirSync(here).filter((n) => n.endsWith(".test.ts"))) {
      const text = readFileSync(join(here, f), "utf8");
      for (const m of text.matchAll(/describeOperation\(\s*(\w+)\s*,/g)) described.add(m[1] ?? "");
    }
    const missing = operationTypes().filter((t) => !described.has(t));
    expect(missing, "operations without describeOperation(...) cases").toEqual([]);
  });
});
