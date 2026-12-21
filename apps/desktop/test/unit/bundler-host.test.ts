/**
 * The bundler's host (esbuild-wasm-guarded.ts) with a stand-in bundler process that answers with its
 * process id: a build past the limit or a crash ends its process, the next build gets a new one, it
 * starts with Kinetic's V8 flag and without Node's own variables, and at most a few processes stay alive.
 * Last, the real bundler process ends when main does, even one that hangs.
 */
import { spawn, spawnSync } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, inject, it, onTestFinished, vi } from "vitest";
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
  const { execArgv, env, pid } = process;
  const code = request.entry === "started" ? JSON.stringify([execArgv, Object.keys(env).filter((k) => /^NODE_/i.test(k))]) : String(pid);
  const outcome = { code, inputs: [], errors: [], reads: [], refused: [], asar: [], unsure: [] };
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

  it("starts the process with the V8 flag alone, and no variable that makes Node load or write", async () => {
    vi.stubEnv("NODE_OPTIONS", `--require=${JSON.stringify(join(dir, "not-there.cjs"))}`);
    for (const name of ["NODE_V8_COVERAGE", "NODE_COMPILE_CACHE"])
      vi.stubEnv(name, join(dir, name));
    try {
      const b = guardedWasmBundler(workerFile);
      const started = JSON.parse((await ask(b, "/p", "started")).code ?? "");
      expect(started).toEqual([["--wasm-tiering-budget=1000000000"], []]);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("would not start with a flag V8 doesn't know, so the test above proves V8 takes it", () => {
    const run = (flag: string) => spawnSync(process.execPath, [flag, "-e", "0"]).status;
    expect(run("--wasm-tiering-budget=1000000000")).toBe(0);
    expect(run("--wasm-tiering-budgets=1000000000")).not.toBe(0);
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

it.each(["idle", "hung"])("ends an %s bundler process when main is killed", async (state) => {
  // a stand-in main that starts the real bundler process, which says both ids; hung, it then never yields
  const main = join(dir, "main.cjs");
  const preload = join(dir, `${state}.cjs`);
  writeFileSync(
    preload,
    `if (require("node:worker_threads").isMainThread) setTimeout(() => {
  require("node:fs").writeSync(1, process.pid + " " + process.ppid);
  if (${state === "hung"}) for (;;) {}
}, 200);`,
  );
  writeFileSync(
    main,
    `const execArgv = ["--require", process.argv[3]];
require("node:child_process").fork(process.argv[2], [], { serialization: "advanced", execArgv });`,
  );
  // where there is a shell, main's parent never notices main's end, so its id stays taken
  const args = [process.execPath, main, inject("bundlerWorker"), preload];
  const [command = "", ...rest] =
    process.platform === "win32" ? args : ["sh", "-c", '"$@" & exec sleep 30', "sh", ...args];
  const m = spawn(command, rest, { stdio: ["ignore", "pipe", "inherit"] });
  onTestFinished(() => void m.kill("SIGKILL"));
  const said = await new Promise<string>((r) => m.stdout.once("data", (d) => r(String(d))));
  const [pid = 0, mainPid = 0] = said.split(" ").map(Number);
  // a hung one that outlives main would run for ever: leave none behind, on a timeout too
  onTestFinished(() => void (alive(pid) && process.kill(pid, "SIGKILL")));
  expect(alive(pid)).toBe(true);
  process.kill(mainPid, "SIGKILL");
  expect(await gone(pid)).toBe(true);
});
