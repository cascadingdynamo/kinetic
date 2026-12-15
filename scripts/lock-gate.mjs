// The integration runner's unit boundary for the heavy lock (#176): every test file asks the
// runner before it starts (apps/desktop/test/integration/lock-gate.ts, a vitest setup file, over
// a local socket). Between files the runner may give the lock way to waiting work: it holds new
// files back until the running ones have ended, so nothing is frozen mid-file, then hands the
// lock over, takes it back and lets them start. An overdue hold tells every later file to stop.
// The gate also reads memory before each file starts (#217): a run's memory can go to other work
// mid-run, so a file starts only when one more test app fits (gateMemory).
// Not in CI, and not on Windows: there is no gate there.
// Guide: docs/guide/parallel-work.md
import { rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  appsThatFit,
  biggestProcesses,
  duration,
  MEMORY_MB,
  memoryMeasured,
  memoryNeed,
  memoryNow,
  memoryWaitLine,
} from "./heavy-lock.mjs";

/** The environment variable that tells a test file where the gate is. */
export const GATE_VAR = "KINETIC_LOCK_GATE";

/** How long a test app takes to reach its memory after its file starts, before the reading shows it. */
export const APP_RAMP_MS = 30_000;
/** How long a run with nothing running waits for memory before it runs one file at a time anyway. */
export const MEMORY_WAIT_MS = 5 * 60_000;

/**
 * The gate's memory check (#217), or null where it is off (KINETIC_MIN_MEM_MB set outright,
 * Windows, no /proc/meminfo to read): `look()` reads memory now ({ fit: more apps that fit, or null; haveMb; need: one more
 * app's need, as memoryNeed gives it }). The clock, the reading, the log and the re-check timer
 * are injectable, for its tests.
 */
export function gateMemory({
  memory = memoryNow,
  measured = () => memoryMeasured(),
  env = process.env,
  platform = process.platform,
  now = Date.now,
  log = (line) => console.error(line),
  biggest = () => biggestProcesses(),
  schedule = (fn, ms) => setTimeout(fn, ms).unref?.(),
} = {}) {
  if (appsThatFit({ availableMb: 0, totalMb: 0, env, platform }) === null) return null;
  // without /proc/meminfo the reading is os.freemem(), which leaves out the page cache and reads
  // far too low: every file would be held, so the gate does not judge memory there
  if (!measured()) return null;
  return {
    look: () => {
      const m = memory();
      return {
        fit: appsThatFit({ availableMb: m.available, totalMb: m.total, env, platform }),
        haveMb: m.available,
        need: memoryNeed({ jobMb: MEMORY_MB.app, totalMb: m.total, env, platform }),
      };
    },
    now,
    log,
    biggest,
    schedule,
    rampMs: APP_RAMP_MS,
    pollMs: 2000,
    reportMs: 30_000,
    maxWaitMs: MEMORY_WAIT_MS,
  };
}

/**
 * The gate's decisions, without sockets. `check()` resolves { action: "go" | "giveWay" |
 * "stop", message? }; `giveWay(decision)` hands the lock over and resolves once it is back.
 * A connection is { reply(line) }: "go", or "stop <why>". `start(c)` is a file asking to start,
 * `end(c)` a file that has ended (or whose connection closed). Returns promises that settle
 * once the gate has done what it can now; they never reject: a check or hand-over that throws
 * stops the gate, and every file waiting or still to come is told why.
 * With `memory` (gateMemory), a file starts only when its test app fits the memory available
 * now, counting files started in the last `rampMs` as using theirs already (`memoryRoom`).
 */
export function createGate({ check, giveWay, memory = null }) {
  const running = new Set();
  const startedAt = new Map();
  const pending = [];
  let busy = false;
  let again = false;
  let stopped = null;
  // memory is short now: { since, said, lastReport, oneAtATime }, or null
  let short = null;
  let recheck = false;
  const later = () => {
    if (recheck) return;
    recheck = true;
    memory.schedule(() => {
      recheck = false;
      pump();
    }, memory.pollMs);
  };
  /**
   * How many waiting files may start now for memory: the apps that fit, less those of files
   * still starting. Short with files running: none until one more fits (said once). Short with
   * none running: waits, saying so every `reportMs`; after `maxWaitMs`, one file at a time.
   */
  const memoryRoom = () => {
    if (!memory) return Number.POSITIVE_INFINITY;
    const t = memory.now();
    let starting = 0;
    for (const c of running) if (t - startedAt.get(c) < memory.rampMs) starting++;
    const m = memory.look();
    if (m.fit === null) return Number.POSITIVE_INFINITY;
    const room = m.fit - starting;
    if (room >= 1) {
      short = null;
      return room;
    }
    short ??= { since: t, said: false, lastReport: null, oneAtATime: false };
    if (running.size > 0) {
      if (!short.said && !short.oneAtATime) {
        memory.log(
          `memory: ${m.haveMb} MB available, so test files wait to start until one more test ` +
            `app fits (${m.need.needMb} MB); ${running.size} running`,
        );
        short.said = true;
      }
      return 0;
    }
    if (short.oneAtATime) return 1;
    const waited = t - short.since;
    if (waited >= memory.maxWaitMs) {
      short.oneAtATime = true;
      memory.log(
        `memory: still short after ${duration(waited)} (${m.haveMb} MB available, the next ` +
          `test file needs ${m.need.needMb} MB); test files run one at a time`,
      );
      return 1;
    }
    if (short.lastReport === null || t - short.lastReport >= memory.reportMs) {
      memory.log(
        memoryWaitLine({
          haveMb: m.haveMb,
          need: m.need,
          what: "the next test file",
          elapsedMs: waited,
          biggest: memory.biggest(),
        }),
      );
      short.lastReport = t;
    }
    return 0;
  };
  const pump = async () => {
    if (busy) {
      again = true;
      return;
    }
    busy = true;
    try {
      do {
        again = false;
        if (pending.length === 0) break;
        if (!stopped) {
          try {
            const d = await check();
            if (d.action === "stop") stopped = d.message ?? "stopped";
            else if (d.action === "giveWay") {
              // a boundary only once nothing runs: the files still running end first
              if (running.size > 0) continue;
              await giveWay(d);
              // the time the lock was another job's is not this run's wait for memory
              short = null;
            }
          } catch (e) {
            // the lock may be gone (its holder died during a hand-over): run nothing unlocked
            stopped = `stopped: the heavy lock failed at a boundary (${e?.message ?? e})`;
          }
        }
        if (stopped) {
          for (const c of pending.splice(0)) c.reply(`stop ${stopped}`);
          continue;
        }
        const room = memoryRoom();
        for (const c of pending.splice(0, Math.min(room, pending.length))) {
          running.add(c);
          startedAt.set(c, memory ? memory.now() : 0);
          c.reply("go");
        }
        // files held for memory: look again by itself, not only when a file ends
        if (pending.length > 0) later();
      } while (again);
    } finally {
      busy = false;
    }
  };
  return {
    start: (c) => {
      pending.push(c);
      return pump();
    },
    end: (c) => {
      running.delete(c);
      startedAt.delete(c);
      const i = pending.indexOf(c);
      if (i >= 0) pending.splice(i, 1);
      return pump();
    },
  };
}

/**
 * Serves the gate for `lock` (from acquireHeavyLock) on a local socket; resolves to its path
 * (for GATE_VAR), or null where there is no gate (CI, Windows). Under an outer owner (the lock's
 * mode `held`: a stress run's runs) it does the memory check alone.
 * The socket goes when this process exits.
 */
export async function serveGate(
  lock,
  {
    log = (line) => console.error(line),
    dir,
    platform = process.platform,
    memory = gateMemory({ log, platform }),
  } = {},
) {
  if (lock.mode === "skip" || platform === "win32") return null;
  // under an outer owner (a stress run's runs) the gate does the memory check only: the lock's
  // turns are the owner's
  const own = lock.mode === "flock";
  const gate = createGate({
    check: async () => (own ? lock.decide() : { action: "go" }),
    giveWay: (d) => lock.giveWay(d.to, log),
    memory,
  });
  const name = `kinetic-gate-${process.pid}.sock`;
  const wanted = join(dir || process.env.XDG_RUNTIME_DIR || tmpdir(), name);
  // a socket path must fit sun_path (104 bytes with its NUL on macOS, 108 on Linux); a deep temp
  // folder (macOS's per-user one, a test run's) can pass that, so the socket goes in /tmp then
  const path = Buffer.byteLength(wanted) < 104 ? wanted : join("/tmp", name);
  rmSync(path, { force: true });
  const server = createServer((sock) => {
    const c = {
      reply: (line) => {
        if (!sock.destroyed) sock.write(`${line}\n`);
      },
    };
    let buf = "";
    let asked = false;
    sock.on("data", (d) => {
      buf += d;
      if (!asked && buf.includes("\n")) {
        asked = true;
        gate.start(c);
      }
    });
    sock.on("error", () => {});
    sock.on("close", () => gate.end(c));
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(path, resolve);
  });
  server.unref();
  process.on("exit", () => rmSync(path, { force: true }));
  return path;
}
