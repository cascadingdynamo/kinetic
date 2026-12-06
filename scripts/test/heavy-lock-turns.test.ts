/**
 * The heavy lock's turns (#176): estimates and the 30-minute cap, re-justifying an overdue
 * hold, giving way between units (with the needed-by exception), the read-only status, and the
 * integration runner's file gate. Pure parts with a scripted clock; the few process tests wait
 * on markers and exits, never on time.
 */
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it, vi } from "vitest";
// @ts-expect-error plain .mjs script
import * as heavy from "../heavy-lock.mjs";
// @ts-expect-error plain .mjs script
import { createGate } from "../lock-gate.mjs";
import { markerCode, waitForMarker, writeMarker } from "./marker.js";
import { alive, childrenOf, cmdline } from "./procs.js";

const {
  CAP_MS,
  CHECKOUT,
  DEFAULT_ESTIMATE_MS,
  withMargin,
  OVERDUE_GRACE_MS,
  capProblem,
  eligible,
  estimateFor,
  giveWayTo,
  holderNeeded,
  holdTimes,
  lastDuration,
  markYielding,
  orderWaiters,
  parseCli,
  parseHoldFlags,
  queueLines,
  recordDuration,
  statusLines,
} = heavy;

const HERE = dirname(fileURLToPath(import.meta.url));
const HELPER = join(HERE, "..", "heavy-lock.mjs");
const dir = mkdtempSync(join(tmpdir(), "kinetic-turns-test-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const MIN = 60_000;

describe("estimates", () => {
  it("default to the kind's typical time, else the last recorded time with a margin", () => {
    expect(DEFAULT_ESTIMATE_MS).toEqual({
      commit: 5 * MIN,
      files: 10 * MIN,
      suite: 15 * MIN,
      other: 30 * MIN,
    });
    expect(estimateFor("commit", null)).toBe(5 * MIN);
    // max(1.5 x, x + 10 min): a run a little slower than the last is never stopped for it
    expect(estimateFor("suite", 12 * MIN)).toBe(22 * MIN);
    expect(estimateFor("suite", 40 * MIN)).toBe(60 * MIN);
    expect(withMargin(4 * MIN)).toBe(14 * MIN);
    expect(estimateFor("newer-kind", null)).toBe(30 * MIN);
    expect(estimateFor("files", Number.NaN)).toBe(10 * MIN);
  });

  it("are remembered per job in the cache folder", () => {
    const env = { XDG_CACHE_HOME: join(dir, "times-cache") };
    expect(lastDuration("cli commit npm run x", env)).toBeNull();
    recordDuration("cli commit npm run x", 4 * MIN, env);
    recordDuration("integration a.test.ts", 7 * MIN, env);
    expect(lastDuration("cli commit npm run x", env)).toBe(4 * MIN);
    expect(lastDuration("integration a.test.ts", env)).toBe(7 * MIN);
    expect(existsSync(join(dir, "times-cache", "kinetic", "heavy-lock-times.json"))).toBe(true);
  });

  it("treat a times file that is valid JSON but not an object as empty", () => {
    for (const [i, text] of ["[1,2]", "null", "42", '"x"'].entries()) {
      const env = { XDG_CACHE_HOME: join(dir, `times-odd-${i}`) };
      mkdirSync(join(env.XDG_CACHE_HOME, "kinetic"), { recursive: true });
      writeFileSync(join(env.XDG_CACHE_HOME, "kinetic", "heavy-lock-times.json"), text);
      expect(lastDuration("k", env)).toBeNull();
      recordDuration("k", 3 * MIN, env);
      expect(lastDuration("k", env)).toBe(3 * MIN);
    }
  });
});

describe("the 30-minute cap", () => {
  it("refuses an estimate given outright over 30 min by a job with units, without a reason", () => {
    expect(CAP_MS).toBe(30 * MIN);
    expect(capProblem({ estimateMs: 30 * MIN })).toBeNull();
    expect(capProblem({ estimateMs: 31 * MIN })).toMatchObject({
      refuse: true,
      message: expect.stringMatching(/over the 30 min cap.*--long/),
    });
    expect(capProblem({ estimateMs: 31 * MIN, longReason: "10 runs for #88" })).toBeNull();
    expect(capProblem({ estimateMs: 31 * MIN, longReason: "  " })?.refuse).toBe(true);
  });
  it("only warns for a worked-out estimate (one slow run never locks a job out) or a job without units", () => {
    expect(capProblem({ estimateMs: 45 * MIN, explicit: false })).toMatchObject({
      refuse: false,
      message: expect.stringMatching(/worked out from recorded times.*goes ahead.*--long/),
    });
    expect(capProblem({ estimateMs: 45 * MIN, units: false })?.refuse).toBe(false);
  });
});

describe("holdTimes (re-justify at estimate + 10 min)", () => {
  const t0 = Date.parse("2026-12-04T10:00:00Z");
  const holder = { since: new Date(t0).toISOString(), estimateMs: 20 * MIN, pausedMs: 0 };
  it("is on time until the estimate, then past it, then overdue 10 min after", () => {
    expect(OVERDUE_GRACE_MS).toBe(10 * MIN);
    expect(holdTimes(holder, [], t0 + 19 * MIN).state).toBe("on time");
    expect(holdTimes(holder, [], t0 + 25 * MIN).state).toBe("past estimate");
    expect(holdTimes(holder, [], t0 + 30 * MIN).state).toBe("past estimate");
    expect(holdTimes(holder, [], t0 + 30 * MIN + 1).state).toBe("overdue");
  });
  it("counts only the time held: time given way to others does not count", () => {
    const t = holdTimes({ ...holder, pausedMs: 15 * MIN }, [], t0 + 40 * MIN);
    expect(t.heldMs).toBe(25 * MIN);
    expect(t.state).toBe("past estimate");
  });
  it("an extension moves the limit by its minutes", () => {
    const ext = [{ at: t0 + 29 * MIN, minutes: 15, reason: "run 3 of 3" }];
    const t = holdTimes(holder, ext, t0 + 40 * MIN);
    expect(t.extendMs).toBe(15 * MIN);
    expect(t.state).toBe("past estimate");
    expect(holdTimes(holder, ext, t0 + 45 * MIN + 1).state).toBe("overdue");
  });
  it("a record without an estimate (an older script) has no state", () => {
    expect(holdTimes({ since: holder.since }, [], t0).state).toBeNull();
  });
});

const w = (pid: number, checkout: string, more: Record<string, unknown> = {}) => ({
  pid,
  checkout,
  kind: "other",
  since: pid,
  ...more,
});

describe("holderNeeded (the exception to giving way)", () => {
  const prio = "top\nmid\n";
  it("a hold marked --needed-by is needed", () => {
    expect(holderNeeded(w(1, "mid", { neededBy: "PR #180 merge" }), prio, null)).toMatch(
      /PR #180 merge/,
    );
  });
  it("a hold for an open pull request, or from the top of the priority list, counts as needed", () => {
    expect(holderNeeded(w(1, "mid", { branch: "fix/x" }), prio, new Set(["fix/x"]))).toMatch(
      /open pull request/,
    );
    expect(holderNeeded(w(1, "top"), prio, null)).toMatch(/top of the priority list/);
  });
  it("anything else is not", () => {
    expect(holderNeeded(w(1, "mid"), prio, null)).toBeNull();
    expect(holderNeeded(w(1, "elsewhere"), "", null)).toBeNull();
  });
});

describe("giveWayTo (who a holder lets through at a unit boundary)", () => {
  const prio = "top\nmid\nlow\n";
  it("a hold nobody needs gives way to any waiting job", () => {
    const h = w(1, "mid");
    const q = orderWaiters([w(2, "low"), w(3, "unlisted")], prio, null);
    expect(giveWayTo(h, q, prio, null).map((x: { pid: number }) => x.pid)).toEqual([2, 3]);
  });
  it("a needed hold gives way only to waiting jobs that rank above it", () => {
    const h = w(1, "mid", { neededBy: "the release" });
    const q = orderWaiters([w(2, "low"), w(3, "top")], prio, null);
    expect(giveWayTo(h, q, prio, null).map((x: { pid: number }) => x.pid)).toEqual([3]);
    expect(giveWayTo(h, orderWaiters([w(2, "low")], prio, null), prio, null)).toEqual([]);
  });
  it("an open pull request's job outranks a needed hold without one", () => {
    const h = w(1, "top", { neededBy: "x" });
    const q = orderWaiters([w(2, "low", { branch: "pr" })], prio, new Set(["pr"]));
    expect(giveWayTo(h, q, prio, new Set(["pr"])).map((x: { pid: number }) => x.pid)).toEqual([2]);
  });
  it("never to a stopped waiter, or to one that itself gave way and waits its turn back", () => {
    const h = w(1, "mid");
    const q = markYielding(
      orderWaiters([w(2, "low", { stopped: true }), w(3, "low", { yieldingTo: [1] })], prio, null),
      1,
    );
    expect(giveWayTo(h, q, prio, null)).toEqual([]);
  });
  it("to a job marked waiting for memory only once its need fits the memory available now", () => {
    const h = w(1, "mid");
    const q = orderWaiters([w(2, "low", { memWait: { haveMb: 100, needMb: 2000 } })], prio, null);
    expect(giveWayTo(h, q, prio, null)).toEqual([]);
    expect(giveWayTo(h, q, prio, null, 1000)).toEqual([]);
    expect(giveWayTo(h, q, prio, null, 2500).map((x: { pid: number }) => x.pid)).toEqual([2]);
  });
  it("nothing waiting: nothing to give way to", () => {
    expect(giveWayTo(w(1, "mid"), [], prio, null)).toEqual([]);
  });
});

describe("a job that gave way (re-queued at the front of its rank)", () => {
  it("waits until every job it let through has had its turn, then goes first in its rank", () => {
    const back = w(9, "mid", { resumed: true, yieldingTo: [2], since: 99 });
    const others = [w(2, "mid"), w(3, "mid", { since: 1 })];
    // job 2 still waits: the one that gave way is not eligible
    let q = markYielding(orderWaiters([...others, back], "mid\n", null), null);
    expect(eligible(q).map((x: { pid: number }) => x.pid)).toEqual([3, 2]);
    // job 2 holds the lock now: still not eligible
    q = markYielding(orderWaiters([others[1], back], "mid\n", null), 2);
    expect(eligible(q).map((x: { pid: number }) => x.pid)).toEqual([3]);
    // job 2 is done: first in its rank again, before job 3 that came earlier
    q = markYielding(orderWaiters([others[1], back], "mid\n", null), null);
    expect(eligible(q).map((x: { pid: number }) => x.pid)).toEqual([9, 3]);
  });
  it("still lets higher-ranked work go first", () => {
    const back = w(9, "mid", { resumed: true, yieldingTo: [] });
    const q = markYielding(orderWaiters([back, w(4, "top")], "top\nmid\n", null), null);
    expect(eligible(q).map((x: { pid: number }) => x.pid)).toEqual([4, 9]);
  });
  it("a stopped job it let through does not hold it back", () => {
    const back = w(9, "mid", { resumed: true, yieldingTo: [2] });
    const q = markYielding(orderWaiters([back, w(2, "mid", { stopped: true })], "", null), null);
    expect(eligible(q).map((x: { pid: number }) => x.pid)).toEqual([9]);
  });
});

describe("parseHoldFlags (the runners take the hold's flags among their own)", () => {
  it("takes --estimate, --long and --needed-by out, in either form, and leaves the rest", () => {
    expect(
      parseHoldFlags(["a.test.ts", "--long", "ten runs", "--runs", "10", "--needed-by=PR #9"]),
    ).toEqual({
      flags: { longReason: "ten runs", neededBy: "PR #9" },
      rest: ["a.test.ts", "--runs", "10"],
    });
    expect(parseHoldFlags(["--estimate=12"]).flags).toEqual({ estimateMin: 12 });
  });
  it("refuses an empty reason or a bad estimate", () => {
    expect(() => parseHoldFlags(["--long"])).toThrow(/--long needs a reason/);
    expect(() => parseHoldFlags(["--needed-by", ""])).toThrow(/--needed-by needs/);
    expect(() => parseHoldFlags(["--estimate", "0"])).toThrow(/--estimate needs/);
  });
});

describe("parseCli", () => {
  it("keeps the old forms: [--kind K] <command>, and --queue", () => {
    expect(parseCli(["npm", "run", "x"])).toMatchObject({
      mode: "run",
      kind: "other",
      command: ["npm", "run", "x"],
    });
    expect(parseCli(["--kind", "commit", "npm", "run", "x"])).toMatchObject({
      mode: "run",
      kind: "commit",
      command: ["npm", "run", "x"],
    });
    expect(parseCli(["--queue"])).toEqual({ mode: "queue" });
    expect(parseCli(["--kind", "bogus", "x"])).toHaveProperty("error");
    expect(parseCli([])).toHaveProperty("error");
  });
  it("reads the hold flags before the command, never the command's own", () => {
    expect(
      parseCli([
        "--long",
        "slow",
        "--needed-by",
        "PR #9",
        "--estimate",
        "40",
        "cmd",
        "--long",
        "x",
      ]),
    ).toEqual({
      mode: "run",
      kind: "other",
      estimateMin: 40,
      longReason: "slow",
      neededBy: "PR #9",
      command: ["cmd", "--long", "x"],
    });
  });
  it("status is read-only and takes nothing more", () => {
    expect(parseCli(["status"])).toEqual({ mode: "status" });
    expect(parseCli(["status", "x"])).toHaveProperty("error");
  });
  it("extend takes a reason and optional minutes (15 by default, 30 at most)", () => {
    expect(parseCli(["extend", "run 3 is slow"])).toEqual({
      mode: "extend",
      reason: "run 3 is slow",
      minutes: 15,
    });
    expect(parseCli(["extend", "--minutes", "20", "--reason", "slow"])).toEqual({
      mode: "extend",
      reason: "slow",
      minutes: 20,
    });
    expect(parseCli(["extend"])).toHaveProperty("error");
    expect(parseCli(["extend", "x", "--minutes", "31"])).toHaveProperty("error");
  });
});

describe("statusLines", () => {
  const t0 = Date.parse("2026-12-04T10:00:00Z");
  const holder = {
    pid: 42,
    checkout: "/w/lock-queue",
    branch: "feat/heavy-lock-queue",
    kind: "other",
    command: "node scripts/test-integration-stress.mjs --runs 4",
    since: new Date(t0).toISOString(),
    estimateMs: 40 * MIN,
    pausedMs: 0,
    longReason: "four runs for #88",
    neededBy: "PR #180",
    units: true,
    progress: "run 2/4 done",
  };
  it("shows the holder: kind, estimate, time held, reasons, progress, then the queue", () => {
    const lines = statusLines(
      {
        holder,
        extendEntries: [{ at: t0 + 30 * MIN, minutes: 15, reason: "run 3 hung once" }],
        waiters: [w(7, "co-a", { since: t0 + MIN })],
        openPrs: null,
      },
      t0 + 12 * MIN,
    );
    const text = lines.join("\n");
    expect(text).toMatch(/^running\s+lock-queue\s+other\s+for 12 min 0 s$/m);
    expect(text).toMatch(/^1st\s+co-a\s+other\s+waiting 11 min 0 s$/m);
    expect(text).toContain("pid 42, lock-queue (feat/heavy-lock-queue)");
    expect(text).toContain("estimate 40 min + 15 min extended, held 12 min 0 s: on time");
    expect(text).toContain('long: "four runs for #88"');
    expect(text).toContain('needed by: "PR #180" (does not give way to lower-ranked work)');
    expect(text).toContain('extended 15 min: "run 3 hung once"');
    expect(text).toContain("run 2/4 done");
  });
  it("an overdue hold with units says it stops at its next one; without units, just overdue", () => {
    const late = t0 + 70 * MIN;
    expect(statusLines({ holder, extendEntries: [], waiters: [] }, late).join("\n")).toMatch(
      /overdue: stops at its next unit unless extended \(heavy-lock\.mjs extend/,
    );
    const plain = { ...holder, units: false, neededBy: undefined, longReason: undefined };
    const text = statusLines({ holder: plain, extendEntries: [], waiters: [] }, late).join("\n");
    expect(text).toMatch(/: overdue \(no units: it runs to the end\)/);
    expect(text).not.toContain("needed by");
  });
  it("shows why a hold counts as needed without --needed-by", () => {
    const plain = { ...holder, neededBy: undefined, checkout: "/w/top", branch: "fix/x" };
    const top = statusLines(
      { holder: plain, extendEntries: [], waiters: [], priority: "top\nother\n" },
      t0,
    ).join("\n");
    expect(top).toContain("needed: the top of the priority list (does not give way");
    const pr = statusLines(
      { holder: plain, extendEntries: [], waiters: [], openPrs: new Set(["fix/x"]) },
      t0,
    ).join("\n");
    expect(pr).toContain("needed: an open pull request");
    const none = statusLines({ holder: plain, extendEntries: [], waiters: [] }, t0).join("\n");
    expect(none).not.toContain("needed");
  });

  it("shows a job that gave way, after those it let through", () => {
    const q = markYielding(
      [w(3, "co-b", { since: t0 }), w(9, "co-a", { since: t0, resumed: true, yieldingTo: [3] })],
      null,
    );
    const lines = queueLines({ holder: null, waiters: q }, t0);
    expect(
      lines.map((l: string) =>
        l
          .split(/\s{2,}/)
          .slice(0, 2)
          .join(" "),
      ),
    ).toEqual(["1st co-b", "gave way co-a"]);
  });
  it("says when nothing is going", () => {
    expect(statusLines({ holder: null, extendEntries: [], waiters: [] }, t0)).toEqual([
      "no heavy job is running or waiting",
    ]);
  });
});

/** A fake connection to the gate: what it was told. */
const conn = () => {
  const said: string[] = [];
  return { said, reply: (line: string) => said.push(line) };
};

describe("createGate (the integration runner's boundary between test files)", () => {
  it("lets a file start at once when nothing waits", async () => {
    const gate = createGate({ check: async () => ({ action: "go" }), giveWay: vi.fn() });
    const a = conn();
    await gate.start(a);
    expect(a.said).toEqual(["go"]);
  });

  it("to give way, holds new files back until the running ones end, then hands over", async () => {
    let action = "go";
    const giveWay = vi.fn(async () => {
      action = "go"; // the other job has had its turn
    });
    const gate = createGate({ check: async () => ({ action }), giveWay });
    const a = conn();
    await gate.start(a);
    action = "giveWay";
    const b = conn();
    const c = conn();
    await gate.start(b);
    await gate.start(c);
    expect(b.said).toEqual([]); // a still runs: no new file starts, nothing is frozen
    expect(giveWay).not.toHaveBeenCalled();
    await gate.end(a);
    expect(giveWay).toHaveBeenCalledTimes(1);
    expect(b.said).toEqual(["go"]);
    expect(c.said).toEqual(["go"]);
  });

  it("an overdue hold stops: every later file is told why, and none starts", async () => {
    const gate = createGate({
      check: async () => ({ action: "stop", message: "10 min past its estimate" }),
      giveWay: vi.fn(),
    });
    const a = conn();
    const b = conn();
    await gate.start(a);
    await gate.start(b);
    expect(a.said).toEqual(["stop 10 min past its estimate"]);
    expect(b.said).toEqual(["stop 10 min past its estimate"]);
  });

  it("a check or hand-over that throws stops the gate: no rejection, every file is answered", async () => {
    for (const fail of ["check", "giveWay"]) {
      const gate = createGate({
        check: async () => {
          if (fail === "check") throw new Error("holder gone");
          return { action: "giveWay" };
        },
        giveWay: async () => {
          throw new Error("holder gone");
        },
      });
      const a = conn();
      const b = conn();
      await expect(gate.start(a)).resolves.toBeUndefined();
      await expect(gate.start(b)).resolves.toBeUndefined();
      expect(a.said).toEqual([expect.stringMatching(/^stop .*heavy lock failed.*holder gone/)]);
      expect(b.said).toHaveLength(1);
    }
  });

  it("a file that ends while the gate is deciding is not lost", async () => {
    let release: () => void = () => {};
    let calls = 0;
    const check = () => {
      calls++;
      if (calls === 2) return new Promise((r) => (release = () => r({ action: "giveWay" })));
      return Promise.resolve({ action: calls === 1 ? "go" : "giveWay" });
    };
    const giveWay = vi.fn(async () => {});
    const gate = createGate({ check, giveWay });
    const a = conn();
    await gate.start(a);
    const b = conn();
    const deciding = gate.start(b); // the check is pending
    const ended = gate.end(a); // a ends meanwhile
    release();
    await deciding;
    await ended;
    await vi.waitFor(() => expect(b.said).toEqual(["go"]));
    expect(giveWay).toHaveBeenCalledTimes(1);
  });
});

// --- process tests: real flock, waits on markers and exits only ---

const LOCK = join(dir, "turns.lock");
const CACHE_HOME = join(dir, "cache");
mkdirSync(join(CACHE_HOME, "kinetic"), { recursive: true });
writeFileSync(
  join(CACHE_HOME, "kinetic", "open-prs.json"),
  JSON.stringify({ fetchedAt: Date.now(), branches: [] }),
);
const ISOLATED = {
  KINETIC_HEAVY_LOCK_FILE: LOCK,
  KINETIC_HEAVY_LOCK_PRIORITY: join(dir, "priority"),
  XDG_CACHE_HOME: CACHE_HOME, // the memory wait has its own tests; these must not wait on the machine's memory
  KINETIC_MIN_MEM_MB: "0",
};
const baseEnv = () => {
  const env: Record<string, string | undefined> = { ...process.env, ...ISOLATED };
  delete env.CI;
  delete env.KINETIC_HEAVY_LOCK_HELD;
  for (const k of Object.keys(env))
    if (k.startsWith("KINETIC_HEAVY_LOCK_") && !(k in ISOLATED)) delete env[k];
  return env;
};
const cli = (args: string[], env: Record<string, string | undefined> = {}) =>
  spawn(process.execPath, [HELPER, ...args], {
    env: { ...baseEnv(), ...env },
    stdio: ["pipe", "pipe", "pipe"],
  });
const collect = (c: ChildProcess) => {
  let out = "";
  c.stdout?.on("data", (d) => {
    out += d;
  });
  c.stderr?.on("data", (d) => {
    out += d;
  });
  const exited = new Promise<number | null>((r) => c.on("exit", (code) => r(code)));
  return { out: () => out, exited };
};

describe.skipIf(process.platform === "win32")("the heavy-lock CLI's new commands", () => {
  it("status never joins the queue, also while a job holds the lock", async () => {
    const marker = join(dir, "status-holder");
    const holder = cli([
      "--needed-by",
      "PR #1",
      process.execPath,
      "-e",
      `${writeMarker(marker)} process.stdin.resume(); process.stdin.on("end", () => process.exit(0));`,
    ]);
    const h = collect(holder);
    try {
      await waitForMarker(marker);
      const out = execFileSync(process.execPath, [HELPER, "status"], {
        env: baseEnv(),
        encoding: "utf8",
      });
      expect(out).toMatch(/^running\s+\S+\s+other/m);
      expect(out).toContain('needed by: "PR #1"');
      expect(out).toContain("estimate 30 min");
      // no waiter was registered by status
      const waiters = existsSync(`${LOCK}.waiters`)
        ? execFileSync("ls", [`${LOCK}.waiters`], { encoding: "utf8" }).trim()
        : "";
      expect(waiters).toBe("");
    } finally {
      holder.stdin?.end();
      await h.exited;
    }
  }, 30_000);

  it("a command (no units) estimated over 30 min without --long is warned, never refused", async () => {
    const marker = join(dir, "cap-cmd");
    const c = cli(["--estimate", "45", process.execPath, "-e", writeMarker(marker)]);
    const r = collect(c);
    expect(await r.exited).toBe(0);
    expect(r.out()).toMatch(/45 min is over the 30 min cap; it goes ahead/);
    expect(existsSync(marker)).toBe(true);
  }, 30_000);

  it("extend re-justifies the hold of this checkout, logs it, and status shows it", async () => {
    const marker = join(dir, "extend-holder");
    const holder = cli([
      process.execPath,
      "-e",
      `${writeMarker(marker)} process.stdin.resume(); process.stdin.on("end", () => process.exit(0));`,
    ]);
    const h = collect(holder);
    try {
      await waitForMarker(marker);
      const out = execFileSync(
        process.execPath,
        [HELPER, "extend", "run 3 is slow", "--minutes", "20"],
        { env: baseEnv(), encoding: "utf8" },
      );
      expect(out).toMatch(/extended the hold by 20 min/);
      const status = execFileSync(process.execPath, [HELPER, "status"], {
        env: baseEnv(),
        encoding: "utf8",
      });
      expect(status).toContain('extended 20 min: "run 3 is slow"');
      const log = readFileSync(join(CACHE_HOME, "kinetic", "heavy-lock.log"), "utf8");
      expect(log).toMatch(/extend .*20 min.*run 3 is slow/);
    } finally {
      holder.stdin?.end();
      await h.exited;
    }
  }, 30_000);

  it("extend with nothing holding the lock says so", async () => {
    const c = cli(["extend", "why"]);
    const r = collect(c);
    expect(await r.exited).toBe(1);
    expect(r.out()).toMatch(/no job holds the heavy lock/);
  }, 30_000);
});

describe.skipIf(process.platform !== "linux")("giving way between units (in-process owner)", () => {
  it("at a boundary the holder lets a waiting job through, then takes the lock back before later ones", async () => {
    const env = baseEnv();
    env.KINETIC_HEAVY_LOCK_FILE = join(dir, "giveway.lock");
    const lock = await heavy.acquireHeavyLock({ env: { ...env }, log: () => {}, units: true });
    const marker = join(dir, "giveway-waiter");
    // a job of another checkout that waits for the lock, then holds it until its stdin ends
    const other = spawn(
      process.execPath,
      [
        HELPER,
        process.execPath,
        "-e",
        `${writeMarker(marker)} process.stdin.resume(); process.stdin.on("end", () => process.exit(0));`,
      ],
      { env, stdio: ["pipe", "ignore", "pipe"] },
    );
    let otherErr = "";
    other.stderr?.on("data", (d) => {
      otherErr += d;
    });
    const otherExited = new Promise((r) => other.on("exit", r));
    const lines: string[] = [];
    try {
      await vi.waitFor(() => expect(otherErr).toMatch(/1st in line/), { timeout: 10_000 });
      const turn = lock.boundary({ progress: "unit 1 done", log: (l: string) => lines.push(l) });
      // the waiting job runs while this one has given way
      await waitForMarker(marker);
      const status = execFileSync(process.execPath, [HELPER, "status"], {
        env,
        encoding: "utf8",
      });
      expect(status).toMatch(/^gave way\s+lock-queue|^gave way\s+\S+/m);
      other.stdin?.end();
      expect(await otherExited).toBe(0);
      expect(await turn).toEqual({ go: true, gaveWay: true });
      expect(lines.join("\n")).toMatch(/giving way to 1 waiting job/);
      const record = JSON.parse(readFileSync(`${env.KINETIC_HEAVY_LOCK_FILE}.holder.json`, "utf8"));
      expect(record.pid).toBe(process.pid);
      expect(record.progress).toBe("unit 1 done");
      expect(alive(other.pid as number)).toBe(false);
    } finally {
      other.kill("SIGKILL");
      await lock.release();
    }
  }, 40_000);

  it("a hold marked needed-by keeps the lock against lower-ranked work", async () => {
    const env = baseEnv();
    env.KINETIC_HEAVY_LOCK_FILE = join(dir, "needed.lock");
    const lock = await heavy.acquireHeavyLock({
      env: { ...env },
      log: () => {},
      units: true,
      neededBy: "PR #5 merge",
    });
    const marker = join(dir, "needed-waiter");
    const other = spawn(process.execPath, [HELPER, process.execPath, "-e", writeMarker(marker)], {
      env,
      stdio: ["ignore", "ignore", "pipe"],
    });
    let otherErr = "";
    other.stderr?.on("data", (d) => {
      otherErr += d;
    });
    const otherExited = new Promise((r) => other.on("exit", r));
    try {
      await vi.waitFor(() => expect(otherErr).toMatch(/1st in line/), { timeout: 10_000 });
      expect(await lock.boundary({ log: () => {} })).toEqual({ go: true, gaveWay: false });
      expect(existsSync(marker)).toBe(false);
    } finally {
      await lock.release();
      await otherExited;
    }
    expect(existsSync(marker)).toBe(true);
  }, 40_000);

  it("past estimate + 10 min, a boundary stops the hold unless it was extended", async () => {
    const env = baseEnv();
    env.KINETIC_HEAVY_LOCK_FILE = join(dir, "overdue.lock");
    let now = Date.now();
    const lock = await heavy.acquireHeavyLock({
      env,
      log: () => {},
      units: true,
      estimateMs: 5 * MIN,
      now: () => now,
    });
    try {
      now += 14 * MIN;
      expect((await lock.boundary({ log: () => {} })).go).toBe(true);
      now += 2 * MIN;
      const stop = await lock.boundary({ log: () => {} });
      expect(stop.go).toBe(false);
      expect(stop.message).toMatch(/10 min past its estimate of 5 min.*extend/);
      // a re-justified hold goes on
      execFileSync(process.execPath, [HELPER, "extend", "slow machine", "--minutes", "10"], {
        env,
        encoding: "utf8",
      });
      expect((await lock.boundary({ log: () => {} })).go).toBe(true);
    } finally {
      await lock.release();
    }
  });

  it("refuses an over-cap estimate without a reason before joining the queue", async () => {
    const env = baseEnv();
    env.KINETIC_HEAVY_LOCK_FILE = join(dir, "cap.lock");
    await expect(
      heavy.acquireHeavyLock({ env, log: () => {}, estimateMs: 31 * MIN, units: true }),
    ).rejects.toMatchObject({ code: "NEEDS_LONG" });
    // worked out from recorded times: it goes ahead, with a warning
    const lines: string[] = [];
    const lock = await heavy.acquireHeavyLock({
      env: { ...env },
      log: (l: string) => lines.push(l),
      typicalMs: 50 * MIN,
      units: true,
    });
    await lock.release();
    expect(lines.join("\n")).toMatch(/50 min is over the 30 min cap \(worked out/);
    expect(existsSync(`${env.KINETIC_HEAVY_LOCK_FILE}.holder.json`)).toBe(false);
  });

  it("the holder record names the checkout folder the priority list uses", async () => {
    const env = baseEnv();
    env.KINETIC_HEAVY_LOCK_FILE = join(dir, "record.lock");
    const lock = await heavy.acquireHeavyLock({ env, log: () => {}, kind: "files" });
    try {
      const r = JSON.parse(readFileSync(`${env.KINETIC_HEAVY_LOCK_FILE}.holder.json`, "utf8"));
      expect(basename(r.checkout)).toBe(basename(CHECKOUT));
      expect(r.estimateMs).toBe(DEFAULT_ESTIMATE_MS.files);
      expect(r.units).toBe(false);
    } finally {
      await lock.release();
    }
  });
});

describe.skipIf(process.platform !== "linux")("the holder's final SIGKILL (#170 review)", () => {
  it("re-checks the group leader's start time right before it: a number reused during the grace is never hit", async () => {
    // The holder reads start times from a fake proc folder (its test seam). The owner guards a
    // group whose leader ignores SIGTERM; once the SIGTERM has come, the test makes the fake
    // folder say the number now belongs to a process with another start, as a reuse would.
    const fake = join(dir, "fake-proc");
    const [ready, termed, owned] = ["kill-ready", "kill-termed", "kill-owned"].map((n) =>
      join(dir, n),
    ) as [string, string, string];
    const leaderCode =
      `process.on("SIGTERM", () => { ${markerCode(termed)} });` +
      ` ${writeMarker(ready)} setInterval(() => {}, 1000);`;
    const stat = (pid: number, start: string) =>
      `${pid} (node) S ${[...Array(18).fill("0"), start].join(" ")}\n`;
    const script = `
        import(${JSON.stringify(HELPER)}).then(async (h) => {
          const { spawn } = await import("node:child_process");
          const fs = await import("node:fs");
          const lock = await h.acquireHeavyLock();
          const leader = spawn(process.execPath, ["-e", ${JSON.stringify(leaderCode)}], { stdio: "ignore", detached: true });
          const start = h.procStart(leader.pid);
          fs.mkdirSync(${JSON.stringify(fake)} + "/" + leader.pid, { recursive: true });
          fs.writeFileSync(${JSON.stringify(fake)} + "/" + leader.pid + "/stat", leader.pid + " (node) S " + "0 ".repeat(18) + start + "\\n");
          await lock.guard(leader.pid, start);
          fs.writeFileSync(${JSON.stringify(`${owned}.tmp`)}, String(leader.pid));
          fs.renameSync(${JSON.stringify(`${owned}.tmp`)}, ${JSON.stringify(owned)});
          setInterval(() => {}, 1000);
        });`;
    const owner = spawn(process.execPath, ["--input-type=module", "-e", script], {
      env: {
        ...baseEnv(),
        KINETIC_HEAVY_LOCK_FILE: join(dir, "kill.lock"),
        KINETIC_TEST_PROC_ROOT: fake,
      },
      stdio: ["pipe", "ignore", "pipe"],
    });
    let ownerErr = "";
    owner.stderr?.on("data", (d) => {
      ownerErr += d;
    });
    const ownerExited = new Promise((r) => owner.on("exit", r));
    let leader = 0;
    try {
      leader = await waitForMarker(owned).catch((e) => {
        throw new Error(`${e.message}\n${ownerErr}`);
      });
      await waitForMarker(ready);
      const holder = childrenOf(owner.pid as number).filter((p) => cmdline(p).includes("exec 9>>"));
      expect(holder).toHaveLength(1);
      owner.kill("SIGKILL");
      await ownerExited;
      await waitForMarker(termed);
      // the number "now" belongs to a process with another start
      writeFileSync(join(fake, String(leader), "stat"), stat(leader, "1"));
      await vi.waitFor(() => expect(alive(holder[0] as number)).toBe(false), {
        timeout: 25_000,
        interval: 100,
      });
      expect(alive(leader)).toBe(true);
    } finally {
      if (leader) process.kill(-leader, "SIGKILL");
      owner.kill("SIGKILL");
    }
  }, 45_000);
});

/** A CLI job that waits for the lock, writes its marker, then holds it until its stdin ends. */
function waiter(env: Record<string, string | undefined>, marker: string) {
  const c = spawn(
    process.execPath,
    [
      HELPER,
      process.execPath,
      "-e",
      `${writeMarker(marker)} process.stdin.resume(); process.stdin.on("end", () => process.exit(0));`,
    ],
    { env, stdio: ["pipe", "ignore", "pipe"] },
  );
  let err = "";
  c.stderr?.on("data", (d) => {
    err += d;
  });
  const exited = new Promise((r) => c.on("exit", r));
  return { c, err: () => err, exited };
}

describe.skipIf(process.platform !== "linux")(
  "giving way: more than one waiter, and a death",
  () => {
    it("lets two waiting jobs through one after the other, then takes the lock back", async () => {
      const env = baseEnv();
      env.KINETIC_HEAVY_LOCK_FILE = join(dir, "chain.lock");
      const lock = await heavy.acquireHeavyLock({ env: { ...env }, log: () => {}, units: true });
      const [ma, mb] = [join(dir, "chain-a"), join(dir, "chain-b")];
      const a = waiter(env, ma);
      await vi.waitFor(() => expect(a.err()).toMatch(/1st in line/), { timeout: 10_000 });
      const b = waiter(env, mb);
      await vi.waitFor(() => expect(b.err()).toMatch(/2nd in line/), { timeout: 10_000 });
      let back = false;
      const turn = lock.boundary({ log: () => {} }).then((r: unknown) => {
        back = true;
        return r;
      });
      try {
        await waitForMarker(ma);
        expect(existsSync(mb)).toBe(false);
        a.c.stdin?.end();
        await a.exited;
        // the second one goes next, before this job comes back
        await waitForMarker(mb);
        expect(back).toBe(false);
        b.c.stdin?.end();
        await b.exited;
        expect(await turn).toEqual({ go: true, gaveWay: true });
      } finally {
        a.c.kill("SIGKILL");
        b.c.kill("SIGKILL");
        await lock.release();
      }
    }, 40_000);

    it("an owner killed while it has given way: its guarded group dies, the job it let through is untouched, and the queue goes on", async () => {
      const env = baseEnv();
      env.KINETIC_HEAVY_LOCK_FILE = join(dir, "death.lock");
      const [guardedM, waiterM, nextM] = ["death-guarded", "death-waiter", "death-next"].map((n) =>
        join(dir, n),
      ) as [string, string, string];
      const child = JSON.stringify([
        "-e",
        `require("node:fs").writeFileSync(${JSON.stringify(`${guardedM}.tmp`)}, String(process.pid)); require("node:fs").renameSync(${JSON.stringify(`${guardedM}.tmp`)}, ${JSON.stringify(guardedM)}); setInterval(() => {}, 1000);`,
      ]);
      // the owner guards a group, then gives way at a boundary once a job waits
      const script = `
      import(${JSON.stringify(HELPER)}).then(async (h) => {
        const lock = await h.acquireHeavyLock({ units: true });
        h.spawnGuarded(lock, process.execPath, ${child}, { stdio: "ignore" });
        for (;;) {
          const d = lock.decide();
          if (d.action === "giveWay") { await lock.giveWay(d.to, () => {}); break; }
          await new Promise((r) => setTimeout(r, 100)); // wait-loop: polls the queue as a runner would between units
        }
        setInterval(() => {}, 1000);
      });`;
      const owner = spawn(process.execPath, ["--input-type=module", "-e", script], {
        env,
        stdio: ["pipe", "ignore", "ignore"],
      });
      const ownerExited = new Promise((r) => owner.on("exit", r));
      let guarded = 0;
      let w: ReturnType<typeof waiter> | null = null;
      try {
        // The guarded child writes its marker only once it runs under the owner's lock (the
        // gate opens after the guard). Start the other job only then: started at once, it can
        // take the lock first on a slow machine, and the owner would never start the child.
        guarded = await waitForMarker(guardedM);
        w = waiter(env, waiterM);
        // the waiter runs: the owner has given way
        await waitForMarker(waiterM);
        owner.kill("SIGKILL");
        await ownerExited;
        await vi.waitFor(() => expect(alive(guarded)).toBe(false), { timeout: 15_000 });
        expect(alive(w.c.pid as number)).toBe(true);
        const status = execFileSync(process.execPath, [HELPER, "status"], {
          env,
          encoding: "utf8",
        });
        expect(status).not.toMatch(/gave way/);
        w.c.stdin?.end();
        expect(await w.exited).toBe(0);
        // the lock is free for the next job
        const next = waiter(env, nextM);
        await waitForMarker(nextM);
        next.c.stdin?.end();
        expect(await next.exited).toBe(0);
      } finally {
        owner.kill("SIGKILL");
        w?.c.kill("SIGKILL");
        if (guarded && alive(guarded)) process.kill(guarded, "SIGKILL");
      }
    }, 40_000);
  },
);

describe.skipIf(process.platform !== "linux")("the holder outlives its owner's pipe", () => {
  it("an owner that dies while the holder answers a try: the holder still ends the guarded groups (no SIGPIPE death)", async () => {
    // The holder answers each "try" on its stdout. An owner that has given way tries again
    // and again; if it dies meanwhile, the answer goes to a closed pipe. The holder must not
    // die of that before it ends the groups it guards.
    const flock = execFileSync("sh", ["-c", "command -v flock"], { encoding: "utf8" }).trim();
    const lockPath = join(dir, "pipe.lock");
    const holder = (stdio: "pipe" | "ignore") =>
      spawn("/bin/sh", ["-c", heavy.HOLDER_SCRIPT, "sh", lockPath, flock], {
        stdio: ["pipe", stdio, "ignore"],
        detached: true,
      });
    // another job holds the lock, so a try waits its 1 s and answers "busy"
    const other = holder("pipe");
    other.stdin?.write("try\n");
    await new Promise<void>((r) =>
      other.stdout?.on("data", (d) => {
        if (String(d).includes("locked")) r();
      }),
    );
    const marker = join(dir, "pipe-guarded");
    const child = spawn(
      process.execPath,
      ["-e", `${writeMarker(marker)} setInterval(() => {}, 1000);`],
      {
        stdio: "ignore",
        detached: true,
      },
    );
    const pid = await waitForMarker(marker);
    const h = holder("pipe");
    const hExited = new Promise((r) => h.on("exit", (code, sig) => r(sig ?? code)));
    try {
      h.stdin?.write(`${pid} ${heavy.procStart(pid)}\n`);
      h.stdin?.write("try\n");
      // the owner dies: its end of both pipes closes while the holder waits in flock
      h.stdout?.destroy();
      h.stdin?.end();
      await vi.waitFor(() => expect(alive(pid)).toBe(false), { timeout: 15_000 });
      expect(await hExited).toBe(0);
    } finally {
      if (alive(pid)) child.kill("SIGKILL");
      other.stdin?.end("done\n");
    }
  }, 30_000);
});
