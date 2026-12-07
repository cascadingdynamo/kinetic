/**
 * A batch written to project.json (`applyProjectBatch`, plan Task 18): one write for the whole
 * batch, the undo calls in reverse order with the values it touched, byte-exact undo, and a batch
 * that changes nothing writes nothing (no history entry follows it).
 */
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { migrateText, type OperationCall } from "@kinetic/project";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ioOf } from "../../src/main/atomic-file.js";
import { applyProjectBatch } from "../../src/main/project-write.js";
import { EXAMPLE_SOURCE } from "../helpers/example.js";
import { realTempDir } from "../helpers/real-temp-dir.js";

const example = join(EXAMPLE_SOURCE, "project.json");
const SAMPLE = (() => {
  const m = migrateText(readFileSync(example, "utf8"));
  if ("problem" in m) throw new Error(m.problem.message);
  return m.text;
})();

let dir: string;
const file = () => join(dir, "project.json");
const read = () => readFileSync(file(), "utf8");
beforeEach(() => {
  dir = realTempDir("kinetic-project-batch-");
  writeFileSync(file(), SAMPLE);
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
});

const move = (from: number): OperationCall => ({ type: "moveClip", payload: { clip: "bg", from } });

describe("applyProjectBatch", () => {
  it("writes a batch once and its undo gives the bytes back", async () => {
    const writeFile = vi.fn(ioOf({}).writeFile);
    const r = await applyProjectBatch(dir, [move(3), move(5)], { writeFile });
    if ("problem" in r) throw new Error(r.reason);
    expect(writeFile).toHaveBeenCalledTimes(1);
    expect(r.inverse).toHaveLength(2);
    // the clip's start, and its keys' frames, which move with it
    expect(r.touched).toContainEqual({ clip: "bg", path: ["from"] });
    expect(r.touched.every((t) => "clip" in t && t.clip === "bg")).toBe(true);
    expect(r.exact).toBeDefined();
    const u = await applyProjectBatch(dir, r.inverse, {}, undefined, r.exact);
    if ("problem" in u) throw new Error(u.reason);
    expect(read()).toBe(SAMPLE);
  });

  it("a batch that changes nothing writes nothing and touches nothing", async () => {
    const before = statSync(file()).mtimeMs;
    const writeFile = vi.fn(ioOf({}).writeFile);
    const r = await applyProjectBatch(dir, [move(0)], { writeFile });
    if ("problem" in r) throw new Error(r.reason);
    expect(writeFile).not.toHaveBeenCalled();
    expect(r.touched).toEqual([]);
    expect(r.exact).toBeUndefined();
    expect(read()).toBe(SAMPLE);
    expect(statSync(file()).mtimeMs).toBe(before);
  });

  it("checks the undo of every call in the batch", async () => {
    // (in a project with no .kinetic yet, a run without the lock checks them once more first)
    mkdirSync(join(dir, ".kinetic"));
    const seen: string[] = [];
    const r = await applyProjectBatch(dir, [move(3), move(5)], {}, (inv) => {
      seen.push(inv.type);
      return null;
    });
    expect("inverse" in r).toBe(true);
    expect(seen).toHaveLength(2);
  });
});
