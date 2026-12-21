/**
 * The bundler's host (esbuild-wasm-guarded.ts) with a stand-in bundler process that answers with its
 * process id: a build past the limit or a crash ends its process, the next build gets a new one, it
 * starts with V8's baseline compiler only, and at most a few processes stay alive. Last, the real
 * bundler process ends when main does.
 */
import { spawn } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, inject, it } from "vitest";
import { guardedWasmBundler } from "../../src/main/bundler/esbuild-wasm-guarded.js";
import { BundlerTimeout } from "../../src/main/bundler/index.js";
import { realTempDir } from "../helpers/real-temp-dir.js";

const dir = realTempDir("kinetic-bundler-host-");
const workerFile = join(dir, "worker.cjs");
// "hang" never yields, as a Go runtime stuck in a loop; "crash" dies, as a killed process does
writeFileSync(
  workerFile,
  `process.on("disconnect", () => process.exit(0));
process.once("message", () => process.on("message", ({ id, request }) => {
  if (request.entry === "hang") for (;;) {}
  if (request.entry === "crash") process.exit(3);
  const code = request.entry === "flags" ? process.execArgv.join(" ") : String(process.pid);
  const outcome = { code, inputs: [], errors: [], reads: [], refused: [] };
  process.send({ id, outcome, last: false });
}));`,
);
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const gone = async (pid: number) => {
  for (let i = 0; i < 100 && alive(pid); i++) await new Promise((r) => setTimeout(r, 50));
  return !alive(pid);
};

const ask = (b: ReturnType<typeof guardedWasmBundler>, root: string, entry = "ok") =>
  b.build({ root, projectDir: root, entry });

describe("the bundler's host", () => {
  it("ends a build past its limit and gives the next build a new worker", async () => {
    const b = guardedWasmBundler(workerFile, { buildLimitMs: 300 });
    const first = (await ask(b, "/p")).code;
    await expect(ask(b, "/p", "hang")).rejects.toBeInstanceOf(BundlerTimeout);
    expect(await gone(Number(first))).toBe(true);
    const next = (await ask(b, "/p")).code;
    expect(next).not.toBeNull();
    expect(next).not.toBe(first);
  });

  it("turns a process that dies into a failed build and gives the next build a new one", async () => {
    const b = guardedWasmBundler(workerFile);
    const first = (await ask(b, "/p")).code;
    await expect(ask(b, "/p", "crash")).rejects.toThrow("the bundler stopped");
    const next = (await ask(b, "/p")).code;
    expect(next).not.toBeNull();
    expect(next).not.toBe(first);
  });

  it("starts the process with WebAssembly on V8's baseline compiler only", async () => {
    const b = guardedWasmBundler(workerFile);
    expect((await ask(b, "/p", "flags")).code).toContain("--liftoff-only");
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

it("ends the bundler process when main ends, however it ends", async () => {
  // a stand-in main that starts the real bundler process, says its id, and is then killed
  const main = join(dir, "main.cjs");
  writeFileSync(
    main,
    `const c = require("node:child_process").fork(process.argv[2], [], { serialization: "advanced" });
console.log(c.pid);`,
  );
  const m = spawn(process.execPath, [main, inject("bundlerWorker")], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  const pid = await new Promise<number>((r) => m.stdout.once("data", (d) => r(Number(String(d)))));
  expect(alive(pid)).toBe(true);
  m.kill("SIGKILL");
  expect(await gone(pid)).toBe(true);
});
