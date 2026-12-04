/**
 * The owners that take the heavy lock in-process (the integration runner and the stress runner)
 * guard every child: a SIGKILL of the owner at any moment, even between a child's start and its
 * guard, leaves nothing of the job running once the lock is free (#163). The children here are
 * fakes (xvfb-run, kwin_wayland, the stress runner's command); no integration test runs.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
// @ts-expect-error plain .mjs script
import { procState } from "../heavy-lock.mjs";
import { waitForMarker, writeMarker } from "./marker.js";
import { alive, childrenOf, cmdline, killSeen, type Seen, see } from "./procs.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const LOCK_CLI = join(HERE, "..", "heavy-lock.mjs");
const RUNNER = join(HERE, "..", "test-integration.mjs");
const STRESS = join(HERE, "..", "test-integration-stress.mjs");
const UNTIL_KILLED = "setInterval(() => {}, 1000);";

const dir = mkdtempSync(join(tmpdir(), "kinetic-lock-owners-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const bin = join(dir, "bin");
// short, outside the run's temp folder: kwin's socket path in it must fit a socket address (108)
const runtime = mkdtempSync("/tmp/klo-");
afterAll(() => rmSync(runtime, { recursive: true, force: true }));
mkdirSync(bin);
const cache = join(dir, "cache");
mkdirSync(join(cache, "kinetic"), { recursive: true });
writeFileSync(
  join(cache, "kinetic", "open-prs.json"),
  JSON.stringify({ fetchedAt: Date.now(), branches: [] }),
);

/** An executable node script in the fake tools folder (first on PATH). */
function tool(name: string, body: string) {
  const p = join(bin, name);
  writeFileSync(p, `#!${process.execPath}\n${body}\n`);
  chmodSync(p, 0o755);
  return p;
}
const marker = (name: string) => join(dir, name);
// a fake xvfb-run: says it runs (its pid), then runs until killed, as the real one does
tool("xvfb-run", `${writeMarker(marker("xvfb"))} ${UNTIL_KILLED}`);
// a fake kwin: serves the socket it is asked for, so the runner goes on to start vitest
tool(
  "kwin_wayland",
  `const a = process.argv; const s = a[a.indexOf("--socket") + 1];
require("node:net").createServer(() => {}).listen(require("node:path").join(process.env.XDG_RUNTIME_DIR, s));
${writeMarker(marker("kwin"))} ${UNTIL_KILLED}`,
);

// a fake kwin that never serves its socket: the runner falls back to the real display (when told)
const badKwinBin = join(dir, "bin-badkwin");
mkdirSync(badKwinBin);
writeFileSync(join(badKwinBin, "kwin_wayland"), `#!${process.execPath}\nprocess.exit(1);\n`);
chmodSync(join(badKwinBin, "kwin_wayland"), 0o755);

/** The environment of an owner: its own lock, queue and runtime folder; no CI, nothing held. */
function ownerEnv(name: string, extra: Record<string, string> = {}) {
  const env: Record<string, string | undefined> = { ...process.env };
  for (const k of ["CI", "KINETIC_HEAVY_LOCK_HELD", "KINETIC_VDISPLAY", "KINETIC_VDISPLAY_ACTIVE"])
    delete env[k];
  return {
    ...env,
    PATH: `${bin}:${env.PATH}`,
    KINETIC_HEAVY_LOCK_FILE: join(dir, `${name}.lock`),
    KINETIC_HEAVY_LOCK_PRIORITY: join(dir, "priority"),
    XDG_CACHE_HOME: cache,
    XDG_RUNTIME_DIR: runtime,
    KINETIC_MIN_MEM_MB: "0",
    ...extra,
  };
}

let owners: ChildProcess[] = [];
/** What a test saw it start; ended afterwards only if it is still that process (procs.ts). */
let strays: Seen[] = [];
afterEach(() => {
  // an owner still running is ours (node has not reaped it); one that exited is left alone
  for (const o of owners) if (o.exitCode === null && o.signalCode === null) o.kill("SIGKILL");
  for (const p of strays) killSeen(p);
  owners = [];
  strays = [];
  for (const m of ["xvfb", "kwin", "stress-cmd", "next"]) rmSync(marker(m), { force: true });
});

function startOwner(argv: string[], env: Record<string, string | undefined>) {
  const owner = spawn(process.execPath, argv, { env, stdio: ["ignore", "ignore", "ignore"] });
  owners.push(owner);
  const exited = new Promise((r) => owner.on("exit", r));
  return { owner, exited };
}

/** The next job takes the lock `name` and runs: it is free (nothing of the killed job holds it). */
async function lockIsFree(name: string) {
  const env = ownerEnv(name, { KINETIC_HEAVY_LOCK_WAIT_S: "30" });
  const next = spawn(
    process.execPath,
    [LOCK_CLI, process.execPath, "-e", writeMarker(marker("next"))],
    {
      env,
      stdio: "ignore",
    },
  );
  expect(await new Promise((r) => next.on("exit", r))).toBe(0);
  expect(existsSync(marker("next"))).toBe(true);
}

/** Kills the stopped or running owner; then everything it started must be gone, and the lock free. */
async function killAndCheck(
  o: { owner: ChildProcess; exited: Promise<unknown> },
  started: number[],
  lock: string,
) {
  strays.push(...started.map(see));
  o.owner.kill("SIGKILL");
  await o.exited;
  await vi.waitFor(() => expect(started.filter(alive)).toEqual([]), { timeout: 20_000 });
  await lockIsFree(lock);
}

const linux = process.platform === "linux";

describe.runIf(linux)(
  "the integration runner guards its children (#163)",
  { timeout: 60_000 },
  () => {
    it("SIGKILLed while xvfb-run runs: xvfb-run dies before the lock is free", async () => {
      const o = startOwner(
        [RUNNER, "no-such-test"],
        ownerEnv("xvfb", { KINETIC_VDISPLAY: "xvfb" }),
      );
      const xvfb = await waitForMarker(marker("xvfb"));
      await killAndCheck(o, [xvfb], "xvfb");
    });

    it("SIGKILLed between starting xvfb-run and guarding it: xvfb-run never runs", async () => {
      const o = startOwner(
        [RUNNER, "no-such-test"],
        ownerEnv("xvfb-gate", { KINETIC_VDISPLAY: "xvfb", KINETIC_TEST_STOP_BEFORE_GUARD: "1" }),
      );
      await vi.waitFor(() => expect(procState(o.owner.pid)).toBe("T"), { timeout: 20_000 });
      const gate = childrenOf(o.owner.pid as number).filter((p) => cmdline(p).includes("xvfb-run"));
      expect(gate).toHaveLength(1);
      await killAndCheck(o, gate, "xvfb-gate");
      expect(existsSync(marker("xvfb"))).toBe(false);
    });

    it("SIGKILLed between starting vitest and guarding it: kwin dies, vitest never runs", async () => {
      const o = startOwner(
        [RUNNER, "no-such-test"],
        ownerEnv("kwin-gate", { KINETIC_TEST_STOP_BEFORE_GUARD: "2" }),
      );
      const kwin = await waitForMarker(marker("kwin"));
      await vi.waitFor(() => expect(procState(o.owner.pid)).toBe("T"), { timeout: 20_000 });
      const gate = childrenOf(o.owner.pid as number).filter((p) => cmdline(p).includes("vitest"));
      expect(gate).toHaveLength(1);
      // still the gate's shell: vitest itself has not started
      expect(cmdline(gate[0] as number)).toMatch(/^\/bin\/sh -c /);
      await killAndCheck(o, [kwin, ...gate], "kwin-gate");
    });

    it("kwin fails, the run falls back to the real display: vitest there is guarded too", async () => {
      const env = ownerEnv("fallback-gate", {
        KINETIC_VDISPLAY: "fallback",
        KINETIC_TEST_STOP_BEFORE_GUARD: "2", // kwin is the 1st guarded start, vitest the 2nd
      });
      env.PATH = `${badKwinBin}:${env.PATH}`;
      const o = startOwner([RUNNER, "no-such-test"], env);
      await vi.waitFor(() => expect(procState(o.owner.pid)).toBe("T"), { timeout: 20_000 });
      const gate = childrenOf(o.owner.pid as number).filter((p) => cmdline(p).includes("vitest"));
      expect(gate).toHaveLength(1);
      expect(cmdline(gate[0] as number)).toMatch(/^\/bin\/sh -c /);
      await killAndCheck(o, gate, "fallback-gate");
    });

    it("SIGKILLed between starting vitest and guarding it on the real display: vitest never runs", async () => {
      const o = startOwner(
        [RUNNER, "no-such-test"],
        ownerEnv("direct-gate", { KINETIC_VDISPLAY: "0", KINETIC_TEST_STOP_BEFORE_GUARD: "1" }),
      );
      await vi.waitFor(() => expect(procState(o.owner.pid)).toBe("T"), { timeout: 20_000 });
      const gate = childrenOf(o.owner.pid as number).filter((p) => cmdline(p).includes("vitest"));
      expect(gate).toHaveLength(1);
      expect(cmdline(gate[0] as number)).toMatch(/^\/bin\/sh -c /);
      await killAndCheck(o, gate, "direct-gate");
    });
  },
);

describe.runIf(linux)("the stress runner guards its runs (#163)", { timeout: 60_000 }, () => {
  const cmd = join(dir, "stress-cmd.cjs");
  writeFileSync(cmd, `${writeMarker(marker("stress-cmd"))} ${UNTIL_KILLED}\n`);
  const args = [STRESS, "--load", "0", "--runs", "1", "--min-mem-gb", "0"];

  it("SIGKILLed during a run: the run dies before the lock is free", async () => {
    const o = startOwner(args, ownerEnv("stress", { KINETIC_STRESS_COMMAND: cmd }));
    const run = await waitForMarker(marker("stress-cmd"));
    await killAndCheck(o, [run], "stress");
  });

  it("SIGKILLed between starting a run and guarding it: the run never starts", async () => {
    const o = startOwner(
      args,
      ownerEnv("stress-gate", { KINETIC_STRESS_COMMAND: cmd, KINETIC_TEST_STOP_BEFORE_GUARD: "1" }),
    );
    await vi.waitFor(() => expect(procState(o.owner.pid)).toBe("T"), { timeout: 20_000 });
    const gate = childrenOf(o.owner.pid as number).filter((p) => cmdline(p).includes(cmd));
    expect(gate).toHaveLength(1);
    await killAndCheck(o, gate, "stress-gate");
    expect(existsSync(marker("stress-cmd"))).toBe(false);
  });
});
