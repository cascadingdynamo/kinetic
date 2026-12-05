// The integration runner's unit boundary for the heavy lock (#176): every test file asks the
// runner before it starts (apps/desktop/test/integration/lock-gate.ts, a vitest setup file, over
// a local socket). Between files the runner may give the lock way to waiting work: it holds new
// files back until the running ones have ended, so nothing is frozen mid-file, then hands the
// lock over, takes it back and lets them start. An overdue hold tells every later file to stop.
// Only where the lock is real (flock): on Windows and in CI there is no gate.
// Guide: docs/guide/parallel-work.md
import { rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** The environment variable that tells a test file where the gate is. */
export const GATE_VAR = "KINETIC_LOCK_GATE";

/**
 * The gate's decisions, without sockets. `check()` resolves { action: "go" | "giveWay" |
 * "stop", message? }; `giveWay(decision)` hands the lock over and resolves once it is back.
 * A connection is { reply(line) }: "go", or "stop <why>". `start(c)` is a file asking to start,
 * `end(c)` a file that has ended (or whose connection closed). Returns promises that settle
 * once the gate has done what it can now; they never reject: a check or hand-over that throws
 * stops the gate, and every file waiting or still to come is told why.
 */
export function createGate({ check, giveWay }) {
  const running = new Set();
  const pending = [];
  let busy = false;
  let again = false;
  let stopped = null;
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
            }
          } catch (e) {
            // the lock may be gone (its holder died during a hand-over): run nothing unlocked
            stopped = `stopped: the heavy lock failed at a boundary (${e?.message ?? e})`;
          }
        }
        for (const c of pending.splice(0)) {
          if (stopped) c.reply(`stop ${stopped}`);
          else {
            running.add(c);
            c.reply("go");
          }
        }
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
      const i = pending.indexOf(c);
      if (i >= 0) pending.splice(i, 1);
      return pump();
    },
  };
}

/**
 * Serves the gate for `lock` (from acquireHeavyLock) on a local socket; resolves to its path
 * (for GATE_VAR), or null where there is no lock to give way (CI, an outer owner, Windows).
 * The socket goes when this process exits.
 */
export async function serveGate(lock, { log = (line) => console.error(line), dir } = {}) {
  if (lock.mode !== "flock" || process.platform === "win32") return null;
  const gate = createGate({
    check: async () => lock.decide(),
    giveWay: (d) => lock.giveWay(d.to, log),
  });
  const path = join(
    dir || process.env.XDG_RUNTIME_DIR || tmpdir(),
    `kinetic-gate-${process.pid}.sock`,
  );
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
