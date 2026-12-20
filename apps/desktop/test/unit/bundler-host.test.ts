/**
 * The bundler's host (esbuild-wasm-guarded.ts) with a stand-in worker that answers with its thread
 * id: a build past the limit ends its worker, and at most a few workers stay alive.
 */
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { guardedWasmBundler } from "../../src/main/bundler/esbuild-wasm-guarded.js";
import { BundlerTimeout } from "../../src/main/bundler/index.js";
import { realTempDir } from "../helpers/real-temp-dir.js";

const dir = realTempDir("kinetic-bundler-host-");
const workerFile = join(dir, "worker.cjs");
// "hang" never yields, as a Go runtime stuck in a loop
writeFileSync(
  workerFile,
  `const { parentPort, threadId } = require("node:worker_threads");
parentPort.once("message", () => parentPort.on("message", ({ id, request }) => {
  if (request.entry === "hang") for (;;) {}
  const outcome = { code: String(threadId), inputs: [], errors: [], reads: [], refused: [] };
  parentPort.postMessage({ id, outcome, last: false });
}));`,
);
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const ask = (b: ReturnType<typeof guardedWasmBundler>, root: string, entry = "ok") =>
  b.build({ root, projectDir: root, entry });

describe("the bundler's host", () => {
  it("ends a build past its limit and gives the next build a new worker", async () => {
    const b = guardedWasmBundler(workerFile, { buildLimitMs: 300 });
    const first = (await ask(b, "/p")).code;
    await expect(ask(b, "/p", "hang")).rejects.toBeInstanceOf(BundlerTimeout);
    const next = (await ask(b, "/p")).code;
    expect(next).not.toBeNull();
    expect(next).not.toBe(first);
  });

  it("keeps at most a few workers, ending the least recently used", async () => {
    const b = guardedWasmBundler(workerFile, { maxWorkers: 2 });
    const a = (await ask(b, "/a")).code;
    const bb = (await ask(b, "/b")).code;
    expect((await ask(b, "/a")).code).toBe(a); // /a used last: /b is the least recent
    await ask(b, "/c");
    expect((await ask(b, "/a")).code).toBe(a);
    expect((await ask(b, "/b")).code).not.toBe(bb);
  });

  it("finishes every build when more projects build at once than workers stay", async () => {
    const b = guardedWasmBundler(workerFile, { maxWorkers: 2 });
    const roots = ["/a", "/b", "/c", "/d", "/e"];
    const all = Promise.all(roots.map((r) => ask(b, r)));
    const late = new Promise((_, fail) => setTimeout(() => fail(new Error("starved")), 4000));
    const out = (await Promise.race([all, late])) as { code: string | null }[];
    expect(out.every((o) => o.code !== null)).toBe(true);
  });
});
