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
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs script
import { procState } from "../heavy-lock.mjs";
import { waitForMarker, waitUntil, writeMarker } from "./marker.js";
import { alive, childrenOf, cmdline, killSeen, type Seen, see } from "./procs.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const LOCK_CLI = join(HERE, "..", "heavy-lock.mjs");
const RUNNER = join(HERE, "..", "test-integration.mjs");
const STRESS = join(HERE, "..", "test-integration-stress.mjs");
const UNTIL_KILLED = "setInterval(() => {}, 1000);";

/**
 * POSIX only: process groups, signals and /proc (Linux). Windows has no lock to guard with
 * (`unlocked` mode) and spawns as before, so nothing here applies there; the fixtures are made
 * only where the tests run.
 */
const linux = process.platform === "linux";
/**
 * Whether kwin's socket (<runtime>/kinetic-test-<pid>-<6 hex>, runtime = <tmp>/klo-XXXXXX) fits a
 * socket address (107 bytes); a very long TMPDIR skips the kwin cases rather than fail them.
 */
const SOCKET_FITS = join(tmpdir(), "klo-XXXXXX", "kinetic-test-4194304-abcdef").length <= 107;

/** The fixtures (made in `setUp`), each removed by `tearDown` even if setting up failed. */
let dir = "";
let runtime = "";
let bin = "";
let badKwinBin = "";
let cache = "";
let stressCmd = "";
const made: string[] = [];
const temp = (prefix: string) => {
  const d = mkdtempSync(join(tmpdir(), prefix));
  made.push(d);
  return d;
};
function tearDown() {
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
}

/** An executable node script in a fake tools folder (first on PATH). */
function tool(folder: string, name: string, body: string) {
  const p = join(folder, name);
  writeFileSync(p, `#!${process.execPath}\n${body}\n`);
  chmodSync(p, 0o755);
  return p;
}
const marker = (name: string) => join(dir, name);

function setUp() {
  dir = temp("kinetic-lock-owners-");
  // its own folder, not inside `dir`: kwin's socket path in it must fit a socket address (108)
  runtime = temp("klo-");
  bin = join(dir, "bin");
  mkdirSync(bin);
  cache = join(dir, "cache");
  mkdirSync(join(cache, "kinetic"), { recursive: true });
  writeFileSync(
    join(cache, "kinetic", "open-prs.json"),
    JSON.stringify({ fetchedAt: Date.now(), branches: [] }),
  );
  // a fake xvfb-run: says it runs (its pid), then runs until killed, as the real one does
  tool(bin, "xvfb-run", `${writeMarker(marker("xvfb"))} ${UNTIL_KILLED}`);
  // a fake kwin: serves the socket it is asked for, so the runner goes on to start vitest
  tool(
    bin,
    "kwin_wayland",
    `const a = process.argv; const s = a[a.indexOf("--socket") + 1];
require("node:net").createServer(() => {}).listen(require("node:path").join(process.env.XDG_RUNTIME_DIR, s));
${writeMarker(marker("kwin"))} ${UNTIL_KILLED}`,
  );
  // a fake kwin that never serves its socket: the runner falls back to the real display (when told)
  badKwinBin = join(dir, "bin-badkwin");
  mkdirSync(badKwinBin);
  tool(badKwinBin, "kwin_wayland", "process.exit(1);");
  // the stress runner's command: says it runs, then runs until killed
  stressCmd = join(dir, "stress-cmd.cjs");
  writeFileSync(stressCmd, `${writeMarker(marker("stress-cmd"))} ${UNTIL_KILLED}\n`);
}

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
function endStrays() {
  // an owner still running is ours (node has not reaped it); one that exited is left alone
  for (const o of owners) if (o.exitCode === null && o.signalCode === null) o.kill("SIGKILL");
  for (const p of strays) killSeen(p);
  owners = [];
  strays = [];
  if (dir)
    for (const m of ["xvfb", "kwin", "stress-cmd", "next"]) rmSync(marker(m), { force: true });
}

function startOwner(argv: string[], env: Record<string, string | undefined>) {
  const owner = spawn(process.execPath, argv, { env, stdio: ["ignore", "ignore", "ignore"] });
  owners.push(owner);
  const exited = new Promise((r) => owner.on("exit", r));
  /** Why a wait for something the owner does is hopeless: it has ended (else undefined). */
  const ended = () =>
    owner.exitCode !== null || owner.signalCode !== null
      ? `the owner ended (${owner.exitCode ?? owner.signalCode}) before it got there`
      : undefined;
  return { owner, exited, ended };
}

/** Waits until the owner is stopped (`KINETIC_TEST_STOP_BEFORE_GUARD` stopped it), or it ends. */
const stopped = (o: { owner: ChildProcess; ended: () => string | undefined }) =>
  waitUntil(
    () => {
      if (procState(o.owner.pid) !== "T") throw new Error("not stopped yet");
    },
    { giveUp: o.ended },
  );

/** The next job takes the lock `name` and runs: it is free (nothing of the killed job holds it). */
async function lockIsFree(name: string) {
  const env = ownerEnv(name, { KINETIC_HEAVY_LOCK_WAIT_S: "0" });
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
  // the owner's cleanup ends them (SIGTERM, then SIGKILL after a grace): wait for that, not for a time
  await waitUntil(() => {
    const left = started.filter(alive);
    if (left.length > 0) throw new Error(`still running: ${left.join(", ")}`);
  });
  await lockIsFree(lock);
}

describe.runIf(linux)("in-process lock owners (POSIX: process groups, signals, /proc)", () => {
  beforeAll(() => {
    try {
      setUp();
    } catch (e) {
      tearDown(); // a setup that throws half way leaves nothing behind
      throw e;
    }
  });
  afterEach(endStrays);
  afterAll(() => {
    endStrays();
    tearDown();
  });

  describe("the integration runner guards its children (#163)", { timeout: 60_000 }, () => {
    it("SIGKILLed while xvfb-run runs: xvfb-run dies before the lock is free", async () => {
      const o = startOwner(
        [RUNNER, "no-such-test"],
        ownerEnv("xvfb", { KINETIC_VDISPLAY: "xvfb" }),
      );
      const xvfb = await waitForMarker(marker("xvfb"), undefined, o.ended);
      await killAndCheck(o, [xvfb], "xvfb");
    });

    it("SIGKILLed between starting xvfb-run and guarding it: xvfb-run never runs", async () => {
      const o = startOwner(
        [RUNNER, "no-such-test"],
        ownerEnv("xvfb-gate", { KINETIC_VDISPLAY: "xvfb", KINETIC_TEST_STOP_BEFORE_GUARD: "1" }),
      );
      await stopped(o);
      const gate = childrenOf(o.owner.pid as number).filter((p) => cmdline(p).includes("xvfb-run"));
      expect(gate).toHaveLength(1);
      await killAndCheck(o, gate, "xvfb-gate");
      expect(existsSync(marker("xvfb"))).toBe(false);
    });

    it.skipIf(!SOCKET_FITS)(
      "SIGKILLed between starting vitest and guarding it: kwin dies, vitest never runs",
      async () => {
        const o = startOwner(
          [RUNNER, "no-such-test"],
          ownerEnv("kwin-gate", { KINETIC_TEST_STOP_BEFORE_GUARD: "2" }),
        );
        const kwin = await waitForMarker(marker("kwin"), undefined, o.ended);
        await stopped(o);
        const gate = childrenOf(o.owner.pid as number).filter((p) => cmdline(p).includes("vitest"));
        expect(gate).toHaveLength(1);
        // still the gate's shell: vitest itself has not started
        expect(cmdline(gate[0] as number)).toMatch(/^\/bin\/sh -c /);
        await killAndCheck(o, [kwin, ...gate], "kwin-gate");
      },
    );

    it("kwin fails, the run falls back to the real display: vitest there is guarded too", async () => {
      const env = ownerEnv("fallback-gate", {
        KINETIC_VDISPLAY: "fallback",
        KINETIC_TEST_STOP_BEFORE_GUARD: "2", // kwin is the 1st guarded start, vitest the 2nd
      });
      env.PATH = `${badKwinBin}:${env.PATH}`;
      const o = startOwner([RUNNER, "no-such-test"], env);
      await stopped(o);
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
      await stopped(o);
      const gate = childrenOf(o.owner.pid as number).filter((p) => cmdline(p).includes("vitest"));
      expect(gate).toHaveLength(1);
      expect(cmdline(gate[0] as number)).toMatch(/^\/bin\/sh -c /);
      await killAndCheck(o, gate, "direct-gate");
    });
  });

  describe("the stress runner guards its runs (#163)", { timeout: 60_000 }, () => {
    const args = [STRESS, "--load", "0", "--runs", "1", "--min-mem-gb", "0"];

    it("SIGKILLed during a run: the run dies before the lock is free", async () => {
      const o = startOwner(args, ownerEnv("stress", { KINETIC_STRESS_COMMAND: stressCmd }));
      const run = await waitForMarker(marker("stress-cmd"), undefined, o.ended);
      await killAndCheck(o, [run], "stress");
    });

    it("SIGKILLed between starting a run and guarding it: the run never starts", async () => {
      const o = startOwner(
        args,
        ownerEnv("stress-gate", {
          KINETIC_STRESS_COMMAND: stressCmd,
          KINETIC_TEST_STOP_BEFORE_GUARD: "1",
        }),
      );
      await stopped(o);
      const gate = childrenOf(o.owner.pid as number).filter((p) => cmdline(p).includes(stressCmd));
      expect(gate).toHaveLength(1);
      await killAndCheck(o, gate, "stress-gate");
      expect(existsSync(marker("stress-cmd"))).toBe(false);
    });
  });
});
