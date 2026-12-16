import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it, vi } from "vitest";
// @ts-expect-error plain .mjs script
import * as heavy from "../heavy-lock.mjs";
import { jsonMarker, markerCode, waitForMarker, writeMarker } from "./marker.js";
import { alive, childrenOf, cmdline, killSeen, type Seen, see } from "./procs.js";

const {
  CHECKOUT,
  KINDS,
  liveHolder,
  liveWaiters,
  lockFile,
  NO_HOLDER_BACKSTOP_MS,
  lockPlan,
  biggestProcesses,
  eligible,
  jobMemoryMb,
  MEMORY_MB,
  memAvailableMb,
  meminfoMb,
  memoryNeed,
  memoryGate,
  memoryShortLine,
  memoryStatusLine,
  oomReserveMb,
  workerCap,
  memoryWaitLine,
  openPrBranches,
  orderWaiters,
  parsePriority,
  placeText,
  prBranchesFromGh,
  prCacheDue,
  prCachePath,
  priorityPath,
  procState,
  queueLines,
  readQueue,
  turnToTry,
  waitForMemory,
  waitingLine,
} = heavy;

const HERE = dirname(fileURLToPath(import.meta.url));
const HELPER = join(HERE, "..", "heavy-lock.mjs");
const dir = mkdtempSync(join(tmpdir(), "kinetic-heavy-test-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("lockFile", () => {
  const none = { uid: 1000, dirExists: () => false };
  it("is one path for the whole machine, whatever the checkout, cwd or TMPDIR", () => {
    const env = { XDG_RUNTIME_DIR: "/run/user/1000", TMPDIR: "/tmp/elsewhere" };
    expect(lockFile(env, none)).toBe(join("/run/user/1000", "kinetic-heavy.lock"));
    expect(lockFile(env, none)).not.toContain(CHECKOUT);
  });
  it("without XDG_RUNTIME_DIR uses the user's runtime folder if there is one", () => {
    const run = { uid: 1000, dirExists: (d: string) => d === "/run/user/1000" };
    expect(lockFile({ TMPDIR: "/tmp/x" }, run)).toBe("/run/user/1000/kinetic-heavy.lock");
  });
  it("else a fixed /tmp path with the uid in it, never TMPDIR", () => {
    expect(lockFile({ TMPDIR: "/tmp/x" }, none)).toBe("/tmp/kinetic-heavy-1000.lock");
    expect(lockFile({}, none, "kinetic-typecheck")).toBe("/tmp/kinetic-typecheck-1000.lock");
  });
  it("can be pointed elsewhere (tests of the lock itself)", () => {
    expect(lockFile({ KINETIC_HEAVY_LOCK_FILE: "/x/l" }, none)).toBe("/x/l");
  });
});

describe("lockPlan", () => {
  it("skips the lock in CI", () => {
    expect(lockPlan({ env: { CI: "true" }, platform: "linux", flock: "/usr/bin/flock" }).mode).toBe(
      "skip",
    );
  });
  it("does not lock again inside a run that holds it (no deadlock)", () => {
    const env = { KINETIC_HEAVY_LOCK_HELD: "123" };
    expect(lockPlan({ env, platform: "linux", flock: "/usr/bin/flock" }).mode).toBe("held");
  });
  it("uses flock(1) when present", () => {
    expect(lockPlan({ env: {}, platform: "linux", flock: "/usr/bin/flock" }).mode).toBe("flock");
  });
  it("runs unlocked with a notice without flock (Windows)", () => {
    const p = lockPlan({ env: {}, platform: "win32", flock: null });
    expect(p.mode).toBe("unlocked");
    expect(p.notice).toMatch(/Windows/);
    expect(lockPlan({ env: {}, platform: "linux", flock: null }).notice).toMatch(/flock/);
  });
  it("runs unlocked with a notice on macOS, even with flock installed (no /proc)", () => {
    const p = lockPlan({ env: {}, platform: "darwin", flock: "/opt/homebrew/bin/flock" });
    expect(p.mode).toBe("unlocked");
    expect(p.notice).toMatch(/macOS/);
  });
});

describe("waitingLine", () => {
  it("names the holder's pid and checkout", () => {
    expect(waitingLine({ pid: 42, checkout: "/w/a" })).toBe(
      "waiting for another Kinetic test run (pid 42, /w/a) to finish",
    );
    expect(waitingLine(null)).toBe("waiting for another Kinetic test run to finish");
  });
  it("says how long it has waited when it repeats", () => {
    expect(waitingLine({ pid: 42, checkout: "/w/a" }, 90_000)).toBe(
      "still waiting for another Kinetic test run (pid 42, /w/a) to finish (1 min 30 s so far)",
    );
    expect(waitingLine(null, 30_000)).toBe(
      "still waiting for another Kinetic test run to finish (30 s so far)",
    );
  });
});

describe("waitingLine with a place in line", () => {
  it("adds the place, also to the repeat", () => {
    expect(waitingLine({ pid: 42, checkout: "/w/a" }, undefined, 0)).toBe(
      "waiting for another Kinetic test run (pid 42, /w/a) to finish (1st in line)",
    );
    expect(waitingLine(null, 30_000, 1)).toBe(
      "still waiting for another Kinetic test run to finish (30 s so far, 2nd in line)",
    );
  });
});

describe("placeText", () => {
  it("says the place in plain ordinals", () => {
    const places = [0, 1, 2, 3, 10, 11, 12, 20, 21, 22, 110].map(placeText);
    expect(places).toEqual([
      "1st in line",
      "2nd in line",
      "3rd in line",
      "4th in line",
      "11th in line",
      "12th in line",
      "13th in line",
      "21st in line",
      "22nd in line",
      "23rd in line",
      "111th in line",
    ]);
  });
});

describe("the priority list", () => {
  it("reads one checkout folder name per line, top first, without blanks or # comments", () => {
    const text =
      "# release next\nfix-toast   # needed by: lock-priority\n\n  lock-priority \r\nfix-toast\n";
    expect(parsePriority(text)).toEqual(["fix-toast", "lock-priority"]);
    expect(parsePriority("")).toEqual([]);
    expect(parsePriority(undefined)).toEqual([]);
  });
  it("lives in the config folder (it outlives a reboot), or where the override says", () => {
    expect(priorityPath({ XDG_CONFIG_HOME: "/c" })).toBe(
      join("/c", "kinetic", "heavy-lock-priority"),
    );
    expect(priorityPath({})).toMatch(/\.config[\\/]kinetic[\\/]heavy-lock-priority$/);
    expect(priorityPath({ KINETIC_HEAVY_LOCK_PRIORITY: "/x/p", XDG_CONFIG_HOME: "/c" })).toBe(
      "/x/p",
    );
  });
});

describe("orderWaiters (who gets the lock next)", () => {
  const w = (pid: number, checkout: string, kind: string, since: number, branch = "") => ({
    pid,
    checkout,
    kind,
    since,
    branch,
  });
  const pids = (ws: { pid: number }[]) => ws.map((x) => x.pid);

  it("knows the kinds, shortest first", () => {
    expect(KINDS).toEqual(["commit", "files", "suite", "other"]);
  });
  it("puts the checkout listed higher first, whatever its kind or arrival", () => {
    const ws = [w(1, "low", "commit", 1), w(2, "high", "other", 9)];
    expect(pids(orderWaiters(ws, "high\nlow\n"))).toEqual([2, 1]);
  });
  it("puts unlisted checkouts after every listed one", () => {
    const ws = [w(1, "none", "commit", 1), w(2, "listed", "suite", 9)];
    expect(pids(orderWaiters(ws, "listed"))).toEqual([2, 1]);
  });
  it("then the shorter kind: commit, named files, full suite, other", () => {
    const ws = [
      w(1, "a", "other", 1),
      w(2, "b", "suite", 2),
      w(3, "c", "files", 3),
      w(4, "d", "commit", 4),
    ];
    expect(pids(orderWaiters(ws, ""))).toEqual([4, 3, 2, 1]);
  });
  it("then first come, first served, then pid", () => {
    const ws = [w(5, "a", "suite", 20), w(3, "b", "suite", 10), w(2, "c", "suite", 20)];
    expect(pids(orderWaiters(ws, undefined))).toEqual([3, 2, 5]);
  });
  it("puts branches with an open pull request first; the list orders within each group", () => {
    const ws = [
      w(1, "listed-top", "commit", 1, "no-pr"),
      w(2, "unlisted-pr", "suite", 9, "pr-b"),
      w(3, "listed-pr", "other", 9, "pr-a"),
      w(4, "unlisted", "commit", 1, "x"),
    ];
    const order = orderWaiters(ws, "listed-top\nlisted-pr\n", new Set(["pr-a", "pr-b"]));
    expect(pids(order)).toEqual([3, 2, 1, 4]);
  });
  it("without a PR list (no gh, offline, old cache) orders by the list alone", () => {
    const ws = [w(1, "a", "commit", 1, "pr-b"), w(2, "b", "commit", 2, "x")];
    expect(pids(orderWaiters(ws, "b", null))).toEqual([2, 1]);
  });
  it("a waiter without a branch (detached) is never in the PR group", () => {
    const ws = [w(1, "a", "commit", 1, ""), w(2, "b", "commit", 2, "pr")];
    expect(pids(orderWaiters(ws, "a", new Set(["", "pr"])))).toEqual([2, 1]);
  });
});

describe("the open pull request cache", () => {
  const now = 10 * 60 * 60 * 1000;
  const cache = (fetchedAt: number, attemptedAt = fetchedAt) =>
    JSON.stringify({ fetchedAt, attemptedAt, branches: ["fix/a", "chore/b"] });
  it("lives in the cache folder", () => {
    expect(prCachePath({ XDG_CACHE_HOME: "/k" })).toBe(join("/k", "kinetic", "open-prs.json"));
  });
  it("gives the open branches while fresh", () => {
    expect(openPrBranches(cache(now - 30 * 60 * 1000), now)).toEqual(new Set(["fix/a", "chore/b"]));
  });
  it("gives no floor when missing, unreadable, or over an hour old", () => {
    expect(openPrBranches("", now)).toBeNull();
    expect(openPrBranches("{not json", now)).toBeNull();
    expect(openPrBranches(JSON.stringify({ branches: [] }), now)).toBeNull();
    expect(openPrBranches(cache(now - 61 * 60 * 1000), now)).toBeNull();
  });
  it("is due for a refresh 5 minutes after the last fetch", () => {
    expect(prCacheDue("", now)).toBe(true);
    expect(prCacheDue(cache(now - 4 * 60 * 1000), now)).toBe(false);
    expect(prCacheDue(cache(now - 6 * 60 * 1000), now)).toBe(true);
  });
  it("keeps only same-repository pull requests (a fork's branch name means nothing here)", () => {
    const out = JSON.stringify([
      { headRefName: "fix/a", isCrossRepository: false },
      { headRefName: "main", isCrossRepository: true },
      { headRefName: "fix/b" },
      null,
    ]);
    expect(prBranchesFromGh(out)).toEqual(["fix/a"]);
    expect(() => prBranchesFromGh("{}")).toThrow();
  });
});

describe("turnToTry (who tries the lock)", () => {
  const w = (pid: number, stopped = false) => ({ pid, stopped });
  it("the first in line tries; the others wait", () => {
    const order = [w(1), w(2), w(3)];
    expect(turnToTry(order, 1, 0)).toBe(true);
    expect(turnToTry(order, 2, 0)).toBe(false);
  });
  it("passes over a stopped waiter", () => {
    const order = [w(1, true), w(2), w(3)];
    expect(turnToTry(order, 2, 0)).toBe(true);
    expect(turnToTry(order, 3, 0)).toBe(false);
  });
  it("lets every eligible waiter try once no holder has been seen for 10 s (backstop)", () => {
    const order = [w(1), w(2), w(3), w(4, true)];
    expect(NO_HOLDER_BACKSTOP_MS).toBe(10_000);
    expect(turnToTry(order, 2, 9_999)).toBe(false);
    expect(turnToTry(order, 3, 9_999)).toBe(false);
    expect(turnToTry(order, 2, 10_000)).toBe(true);
    // two wedged waiters ahead do not keep the third from a free lock
    expect(turnToTry(order, 3, 10_000)).toBe(true);
    expect(turnToTry(order, 4, 60_000)).toBe(false); // stopped: never
    expect(turnToTry(order, 99, 60_000)).toBe(false); // not in line
  });
});

describe("liveWaiters", () => {
  const rec = { pid: 42, procStart: "100", checkout: "a", kind: "commit", since: 1 };
  it("keeps a waiter whose process is the one recorded", () => {
    const r = liveWaiters([rec], { alive: () => true, start: () => "100" });
    expect(r).toEqual({ live: [rec], stale: [] });
  });
  it("drops a waiter whose process is gone or was reused, and junk", () => {
    expect(liveWaiters([rec], { alive: () => false, start: () => null }).live).toEqual([]);
    const reused = liveWaiters([rec, null, { pid: "x" }], { alive: () => true, start: () => "9" });
    expect(reused.live).toEqual([]);
    expect(reused.stale).toHaveLength(3);
  });
  it("keeps a kind it does not know (a newer script's), which then ranks last", () => {
    const d = { alive: () => true, start: () => "100" };
    const future = { ...rec, pid: 43, kind: "huge", since: 0 };
    expect(liveWaiters([future], d)).toEqual({ live: [future], stale: [] });
    const order = orderWaiters([future, { ...rec, kind: "other", since: 9 }], "");
    expect(order.map((x: { kind: string }) => x.kind)).toEqual(["other", "huge"]);
  });
  it("drops a record with a bad kind, a bad time or a bad branch", () => {
    const d = { alive: () => true, start: () => "100" };
    const bad = [
      { ...rec, kind: 7 },
      { ...rec, since: "2026-12-03" },
      { ...rec, since: Number.NaN },
      { ...rec, branch: 7 },
      { ...rec, checkout: null },
      "text",
    ];
    expect(liveWaiters(bad, d).live).toEqual([]);
  });
  it("keeps a stopped waiter (T, t) but marks it; drops a zombie (Z)", () => {
    const at = (state: string) => ({ alive: () => true, start: () => "100", state: () => state });
    expect(liveWaiters([rec], at("T")).live).toEqual([{ ...rec, stopped: true }]);
    expect(liveWaiters([rec], at("t")).live).toEqual([{ ...rec, stopped: true }]);
    expect(liveWaiters([rec], at("S")).live).toEqual([rec]);
    expect(liveWaiters([rec], at("Z"))).toEqual({ live: [], stale: [rec] });
  });
});

describe("the queue folder", () => {
  it.skipIf(process.platform === "win32")(
    "removes every junk or stale file by its own name, keeping live waiters",
    () => {
      const lock = join(dir, "junk.lock");
      const q = `${lock}.waiters`;
      mkdirSync(q, { recursive: true });
      writeFileSync(join(q, "11.json"), "{not json");
      writeFileSync(join(q, "12.json"), "also junk");
      writeFileSync(join(q, "13.json"), JSON.stringify({ pid: 13, kind: "weird" }));
      const me = { pid: process.pid, checkout: "x", kind: "commit", since: 5 };
      writeFileSync(join(q, `${process.pid}.json`), JSON.stringify(me));
      const r = readQueue({ ...process.env, ...ISOLATED, KINETIC_HEAVY_LOCK_FILE: lock });
      expect(r.waiters.map((w: { pid: number }) => w.pid)).toEqual([process.pid]);
      expect(readdirSync(q)).toEqual([`${process.pid}.json`]);
      expect(queueLines(r, 5)).toEqual([`1st  x  commit  waiting 0 s`]);
    },
  );
});

describe("queueLines (--queue)", () => {
  const now = 1_000_000;
  it("shows the holder, then each waiter in order with its kind and wait", () => {
    const lines = queueLines(
      {
        holder: {
          pid: 1,
          checkout: "/w/main-co",
          kind: "suite",
          since: new Date(now - 90_000).toISOString(),
        },
        waiters: [
          { pid: 2, checkout: "fix-toast", kind: "commit", since: now - 5000, branch: "fix/toast" },
          { pid: 3, checkout: "lock-priority", kind: "files", since: now - 65_000, branch: "x" },
        ],
        openPrs: new Set(["fix/toast"]),
      },
      now,
    );
    expect(lines).toEqual([
      "running  main-co        suite       for 1 min 30 s",
      "1st      fix-toast      commit  PR  waiting 5 s",
      "2nd      lock-priority  files       waiting 1 min 5 s",
    ]);
  });
  it("leaves the PR column out when no waiter has one, and says when nothing is going", () => {
    const lines = queueLines(
      { holder: null, waiters: [{ pid: 2, checkout: "a", kind: "other", since: now }] },
      now,
    );
    expect(lines).toEqual(["1st  a  other  waiting 0 s"]);
    const stopped = queueLines(
      {
        holder: { pid: 1, checkout: 7, kind: null, since: "junk" },
        waiters: [
          { pid: 2, checkout: "a", kind: "other", since: now, stopped: true },
          { pid: 3, checkout: "b", kind: "suite", since: now },
        ],
      },
      now,
    );
    expect(stopped).toEqual([
      "running  ?  unknown",
      "1st      b  suite    waiting 0 s",
      "stopped  a  other    waiting 0 s",
    ]);
    expect(queueLines({ holder: null, waiters: [] }, now)).toEqual([
      "no heavy job is running or waiting",
    ]);
  });
});

describe("liveHolder", () => {
  const rec = { pid: 42, start: "100", checkout: "/w/a" };
  it("keeps a holder whose process is the one recorded", () => {
    expect(liveHolder(rec, { alive: () => true, start: () => "100" })).toEqual(rec);
  });
  it("drops a holder whose process is gone or was reused (stale record)", () => {
    expect(liveHolder(rec, { alive: () => false, start: () => null })).toBeNull();
    expect(liveHolder(rec, { alive: () => true, start: () => "999" })).toBeNull();
    expect(liveHolder(null, { alive: () => true, start: () => "100" })).toBeNull();
  });
  it("never takes pid 0 or less as alive (kill(0) would test our own process group)", () => {
    for (const pid of [0, -1]) expect(liveHolder({ ...rec, pid, start: undefined })).toBeNull();
  });
});

describe("the memory a job needs (#217)", () => {
  it("reads MemAvailable and MemTotal in MB", () => {
    const text = "MemTotal:       15153152 kB\nMemFree: 1 kB\nMemAvailable:    2457600 kB\n";
    expect(meminfoMb(text)).toEqual({ available: 2400, total: 14798 });
    expect(memAvailableMb(text)).toBe(2400);
    expect(meminfoMb("nothing here")).toEqual({ available: null, total: null });
  });
  it("scales an integration run with the test apps it opens at once, up to the most it opens", () => {
    const { app, run, maxApps, commit } = MEMORY_MB;
    expect(jobMemoryMb("files", { files: 1 })).toBe(run + app);
    expect(jobMemoryMb("files", { files: 3 })).toBe(run + 3 * app);
    expect(jobMemoryMb("files", { files: 500 })).toBe(run + maxApps * app);
    expect(jobMemoryMb("suite")).toBe(run + maxApps * app);
    // a stress run or packaging: as much as a full suite
    expect(jobMemoryMb("other")).toBe(jobMemoryMb("suite"));
    expect(jobMemoryMb("commit")).toBe(commit);
    // files not known: as much as a full suite, never less
    expect(jobMemoryMb("files")).toBe(jobMemoryMb("suite"));
  });
  // Every memory function takes the platform as an input: these cases name theirs, so the
  // suite holds on any OS (Windows keeps no room for an OOM killer it does not have).
  const PLATFORMS = [
    ["linux", 1480],
    ["win32", 0],
  ] as const;
  it.each(PLATFORMS)(
    "adds the room the OOM killer keeps (10%%) to the job's peak (%s)",
    (platform, room) => {
      expect(memoryNeed({ jobMb: 3000, totalMb: 14798, env: {}, platform })).toEqual({
        needMb: 3000 + room,
        jobMb: 3000,
        reserveMb: room,
        set: false,
      });
    },
  );
  it("keeps no room on Windows, which has no out-of-memory killer", () => {
    expect(memoryNeed({ jobMb: 3000, totalMb: 14798, env: {}, platform: "win32" }).needMb).toBe(
      3000,
    );
    expect(oomReserveMb(14798, "linux")).toBe(1480);
    expect(oomReserveMb(14798, "win32")).toBe(0);
  });
  it("only an integration run waits for memory; a commit check, other jobs and Windows warn", () => {
    expect(memoryGate("suite", "linux")).toBe("wait");
    expect(memoryGate("files", "linux")).toBe("wait");
    expect(memoryGate("commit", "linux")).toBe("warn");
    expect(memoryGate("other", "linux")).toBe("warn");
    expect(memoryGate("suite", "win32")).toBe("warn");
    expect(memoryGate("suite", "darwin")).toBe("warn"); // os.freemem() reads low on macOS
    expect(
      memoryShortLine({
        haveMb: 900,
        need: memoryNeed({ jobMb: 800, totalMb: 10_000, env: {}, platform: "linux" }),
        what: "a commit check",
      }),
    ).toBe(
      "memory is short: 900 MB available, a commit check needs 1800 MB; going on without waiting",
    );
    expect(
      memoryShortLine({
        haveMb: 700,
        need: memoryNeed({ jobMb: 800, totalMb: 10_000, env: {}, platform: "win32" }),
        what: "a commit check",
      }),
    ).toBe(
      "memory is short: 700 MB available, a commit check needs 800 MB; going on without waiting",
    );
  });
  it("caps a run's test apps at what fits the memory available, at least 1, at most vitest's", () => {
    const cap = (availableMb: number, env = {}, platform = "linux") =>
      workerCap({ availableMb, totalMb: 10_000, defaultWorkers: 7, env, platform });
    // 1000 kept for the OOM killer, MEMORY_MB.run for the run, then whole apps
    expect(cap(1000 + MEMORY_MB.run + 3 * MEMORY_MB.app + 10)).toBe(3);
    expect(cap(1000 + MEMORY_MB.run + MEMORY_MB.app - 1)).toBe(1); // never fewer than one
    expect(cap(0)).toBe(1);
    expect(cap(100_000)).toBe(7);
    expect(cap(MEMORY_MB.run + 3 * MEMORY_MB.app, {}, "win32")).toBe(3); // no room kept there
    expect(cap(100, { KINETIC_MIN_MEM_MB: "0" })).toBeNull();
  });
  it("KINETIC_MIN_MEM_MB sets the whole need outright; 0 turns the check off", () => {
    const at = (v: string) =>
      memoryNeed({
        jobMb: 3000,
        totalMb: 14798,
        env: { KINETIC_MIN_MEM_MB: v },
        platform: "linux",
      });
    expect(at("1000").needMb).toBe(1000);
    expect(at("0").needMb).toBe(0);
    expect(() => at("lots")).toThrow(/KINETIC_MIN_MEM_MB/);
  });
  it("a waiter waiting for memory is passed over, so a job that needs less goes first", () => {
    const w = (pid: number, extra = {}) => ({
      pid,
      checkout: "c",
      kind: "suite",
      since: pid,
      ...extra,
    });
    const order = [w(1, { memWait: { haveMb: 1000, needMb: 4800 } }), w(2)];
    expect(eligible(order).map((x: { pid: number }) => x.pid)).toEqual([2]);
    expect(turnToTry(order, 2, 0)).toBe(true);
    expect(turnToTry(order, 1, 0)).toBe(false);
    // a malformed mark does not count
    expect(eligible([w(1, { memWait: { haveMb: "x" } })])).toHaveLength(1);
  });
  it("a memory waiter is eligible again, in its place, once its need fits what is available", () => {
    const w = (pid: number, needMb?: number) => ({
      pid,
      checkout: "c",
      kind: "suite",
      since: pid,
      ...(needMb ? { memWait: { haveMb: 1000, needMb } } : {}),
    });
    const order = [w(1, 4800), w(2, 3000), w(3)];
    const pids = (avail: number) => eligible(order, avail).map((x: { pid: number }) => x.pid);
    expect(pids(1000)).toEqual([3]);
    expect(pids(3000)).toEqual([2, 3]);
    expect(pids(5000)).toEqual([1, 2, 3]);
    // only the first eligible one tries: the order holds once memory is back
    expect(turnToTry(order, 1, 0, 5000)).toBe(true);
    expect(turnToTry(order, 2, 0, 5000)).toBe(false);
    expect(turnToTry(order, 3, 0, 5000)).toBe(false);
  });
  it("--queue and status show a memory waiter, with available against needed", () => {
    const lines = queueLines(
      {
        holder: null,
        waiters: [
          { pid: 2, checkout: "b", kind: "commit", since: 0 },
          {
            pid: 1,
            checkout: "a",
            kind: "suite",
            since: 0,
            memWait: { haveMb: 1900, needMb: 4800 },
          },
        ],
      },
      60_000,
    );
    expect(lines[0]).toMatch(/^1st\s+b\s+commit\s+waiting 1 min 0 s$/);
    expect(lines[1]).toMatch(
      /^memory\s+a\s+suite\s+waiting 1 min 0 s, for memory: 1900 MB available, needs 4800 MB$/,
    );
    // status reads memory now, not what the waiter last wrote; one that fits again is in line
    const waiters = [
      { pid: 1, checkout: "a", kind: "suite", since: 0, memWait: { haveMb: 1900, needMb: 4800 } },
    ];
    expect(queueLines({ holder: null, waiters, availableMb: 2500 }, 0)[0]).toMatch(
      /for memory: 2500 MB available, needs 4800 MB$/,
    );
    expect(queueLines({ holder: null, waiters, availableMb: 5000 }, 0)[0]).toMatch(
      /^1st\s+a\s+suite\s+waiting 0 s$/,
    );
  });
  it.each(PLATFORMS)(
    "the wait line says what it waits for, available against needed, and what uses the most (%s)",
    (platform, room) => {
      const need = memoryNeed({ jobMb: 3000, totalMb: 14798, env: {}, platform });
      const line = memoryWaitLine({
        haveMb: 2100,
        need,
        what: "a full integration run",
        biggest: [{ pid: 7, name: "tsserver", mb: 1210 }],
      });
      expect(line).toBe(
        `waiting for memory: 2100 MB available, a full integration run needs ${3000 + room} MB ` +
          `(3000 for the job, ${room} kept free for the out-of-memory killer); using the most: ` +
          "tsserver (pid 7) 1210 MB",
      );
      expect(memoryWaitLine({ haveMb: 2100, need, what: "x", elapsedMs: 61_000 })).toMatch(
        /^still waiting for memory, 1 min 1 s so far: 2100 MB available/,
      );
    },
  );
  it("status says what is available against what each kind of job needs", () => {
    const line = memoryStatusLine({ available: 3000, total: 10_000 }, {}, "linux", 7);
    expect(line).toContain("memory: 3000 MB available of 10000 MB");
    expect(line).toContain(
      `an integration run waits for ${jobMemoryMb("files", { files: 1 }) + 1000} MB`,
    );
    // 3000 - 1000 kept - the run's own: whole apps of MEMORY_MB.app
    expect(line).toContain(
      `opens ${Math.floor((2000 - MEMORY_MB.run) / MEMORY_MB.app)} of 7 test apps at once now`,
    );
    expect(line).toContain(`a commit check warns below ${MEMORY_MB.commit + 1000} MB`);
    // Windows: no room kept, so a run only warns below its own need
    const win = memoryStatusLine({ available: 3000, total: 10_000 }, {}, "win32", 7);
    expect(win).toContain(
      `an integration run warns below ${jobMemoryMb("files", { files: 1 })} MB`,
    );
    expect(win).toContain(`a commit check warns below ${MEMORY_MB.commit} MB`);
    expect(
      memoryStatusLine(
        { available: 2100, total: 10_000 },
        { KINETIC_MIN_MEM_MB: "900" },
        "linux",
        7,
      ),
    ).toBe("memory: 2100 MB available; every job needs 900 MB (KINETIC_MIN_MEM_MB)");
  });
  it("names the processes using the most memory, from a proc folder", () => {
    const proc = mkdtempSync(join(dir, "proc-"));
    const add = (pid: number, name: string, kb: number | null) => {
      mkdirSync(join(proc, String(pid)));
      writeFileSync(
        join(proc, String(pid), "status"),
        `Name:\t${name}\n${kb === null ? "" : `VmRSS:\t   ${kb} kB\n`}`,
      );
    };
    add(10, "small", 1024);
    add(11, "kthread", null);
    add(12, "big", 2048 * 1024);
    add(13, "middle", 300 * 1024);
    mkdirSync(join(proc, "self"));
    expect(biggestProcesses(2, proc)).toEqual([
      { pid: 12, name: "big", mb: 2048 },
      { pid: 13, name: "middle", mb: 300 },
    ]);
  });

  /** A fake clock: `pause` moves it on. */
  const clock = () => {
    let now = 0;
    return {
      now: () => now,
      pause: async (ms: number) => {
        now += ms;
      },
    };
  };
  const need = { needMb: 4000, jobMb: 3000, reserveMb: 1000, set: false };
  it("alone (no flock): starts at once with enough memory, saying nothing", async () => {
    const lines: string[] = [];
    const r = await waitForMemory({
      need,
      what: "x",
      memory: () => ({ available: 5000, total: 10_000 }),
      biggest: () => [],
      log: (l: string) => lines.push(l),
      ...clock(),
    });
    expect(r.ok).toBe(true);
    expect(lines).toEqual([]);
  });
  it("alone: waits, saying so once and then every report interval, and starts when memory frees", async () => {
    const seen = [1000, 1000, 1000, 5000];
    const lines: string[] = [];
    const r = await waitForMemory({
      need,
      what: "x",
      memory: () => ({ available: seen.shift() ?? 5000, total: 10_000 }),
      biggest: () => [],
      log: (l: string) => lines.push(l),
      intervalMs: 20_000,
      reportMs: 30_000,
      ...clock(),
    });
    expect(r.ok).toBe(true);
    expect(lines).toHaveLength(2); // at 0 s and at 40 s
    expect(lines[0]).toMatch(/^waiting for memory: 1000 MB available, x needs 4000 MB/);
    expect(lines[1]).toMatch(/^still waiting for memory, 40 s so far/);
  });
  it("stops at once, with no further pause, once `stop` says so (a signal during the wait)", async () => {
    let pauses = 0;
    let stopped = false;
    const r = await waitForMemory({
      need,
      what: "x",
      memory: () => ({ available: 1000, total: 10_000 }),
      biggest: () => [],
      log: () => {},
      stop: () => stopped,
      maxWaitS: 600,
      ...(() => {
        const c = clock();
        return {
          now: c.now,
          pause: async (ms: number) => {
            await c.pause(ms);
            pauses++;
            stopped = true;
          },
        };
      })(),
    });
    expect(r).toMatchObject({ ok: false, stopped: true });
    expect(pauses).toBe(1);
  });
  it("alone: gives up after the longest wait with a message naming the override; never with 0", async () => {
    const r = await waitForMemory({
      need,
      what: "x",
      maxWaitS: 60,
      memory: () => ({ available: 1000, total: 10_000 }),
      biggest: () => [],
      log: () => {},
      ...clock(),
    });
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/gave up after 1 min 0 s waiting for memory: 1000 MB available/);
    expect(r.message).toMatch(/KINETIC_MIN_MEM_MB/);
    expect(
      (await waitForMemory({ need: { ...need, needMb: 0 }, what: "x", log: () => {}, ...clock() }))
        .ok,
    ).toBe(true);
  });
});

describe("the lock waits for memory in the queue (#217)", () => {
  /** Only an integration run waits for memory (memoryGate). */
  const SUITE = ["--kind", "suite"];
  /** A fake meminfo the contenders read (KINETIC_TEST_MEMINFO). */
  const meminfo = (availableMb: number) => {
    const file = join(dir, "meminfo");
    writeFileSync(
      `${file}.tmp`,
      `MemTotal: ${10_000 * 1024} kB\nMemAvailable: ${availableMb * 1024} kB\n`,
    );
    renameSync(`${file}.tmp`, file);
    return file;
  };
  it.skipIf(process.platform !== "linux")(
    "a job short of memory waits in line, saying so; one that needs less goes first; it runs once memory frees",
    async () => {
      const fake = meminfo(1000);
      const lock = join(dir, "memory.lock");
      const a = contender(
        "mem-a",
        {
          KINETIC_HEAVY_LOCK_FILE: lock,
          KINETIC_TEST_MEMINFO: fake,
          KINETIC_MIN_MEM_MB: "5000",
          KINETIC_HEAVY_LOCK_REPORT_S: "1",
        },
        HELPER,
        UNTIL_STDIN_ENDS,
        SUITE,
      );
      await vi.waitFor(
        () =>
          expect(a.err()).toMatch(
            /waiting for memory: 1000 MB available, a full integration run needs 5000 MB \(KINETIC_MIN_MEM_MB\)/,
          ),
        { timeout: 10_000 },
      );
      expect(existsSync(a.marker)).toBe(false);
      // status shows it waiting for memory
      const status = execFileSync(process.execPath, [HELPER, "status"], {
        env: {
          ...process.env,
          ...ISOLATED,
          KINETIC_HEAVY_LOCK_FILE: lock,
          KINETIC_TEST_MEMINFO: fake,
        },
        encoding: "utf8",
      });
      expect(status).toMatch(
        /^memory\s+\S+\s+suite\s+waiting .*for memory: 1000 MB available, needs 5000 MB$/m,
      );
      expect(status).toMatch(/^memory: 1000 MB available/m);
      // a job that needs less is not held up behind it
      const b = contender(
        "mem-b",
        {
          KINETIC_HEAVY_LOCK_FILE: lock,
          KINETIC_TEST_MEMINFO: fake,
          KINETIC_MIN_MEM_MB: "500",
        },
        HELPER,
        UNTIL_STDIN_ENDS,
        SUITE,
      );
      await vi.waitFor(() => expect(existsSync(b.marker)).toBe(true), { timeout: 10_000 });
      end(b.child);
      expect(await b.exited).toBe(0);
      expect(existsSync(a.marker)).toBe(false);
      // memory frees up: the first job runs
      meminfo(6000);
      await vi.waitFor(() => expect(existsSync(a.marker)).toBe(true), { timeout: 10_000 });
      end(a.child);
      expect(await a.exited).toBe(0);
    },
    30_000,
  );
  it.skipIf(process.platform !== "linux")(
    "with a live holder, waiters do not judge memory; once it ends they keep their order",
    async () => {
      const fake = meminfo(1000);
      const lock = join(dir, "memory-h.lock");
      const env = (name: string) => ({
        KINETIC_HEAVY_LOCK_FILE: lock,
        KINETIC_TEST_MEMINFO: fake,
        KINETIC_MIN_MEM_MB: name === "mem-h" ? "0" : "5000",
        KINETIC_HEAVY_LOCK_REPORT_S: "1",
      });
      const h = contender("mem-h", env("mem-h"), HELPER, UNTIL_STDIN_ENDS, SUITE);
      await vi.waitFor(() => expect(existsSync(h.marker)).toBe(true), { timeout: 10_000 });
      const b = contender("mem-b2", env("mem-b2"), HELPER, UNTIL_STDIN_ENDS, SUITE);
      await vi.waitFor(() => expect(b.err()).toMatch(/waiting for another Kinetic test run/), {
        timeout: 10_000,
      });
      const c = contender("mem-c2", env("mem-c2"), HELPER, UNTIL_STDIN_ENDS, SUITE);
      await vi.waitFor(() => expect(c.err()).toMatch(/waiting for another Kinetic test run/), {
        timeout: 10_000,
      });
      // the holder runs: neither waiter says or marks anything about memory
      const statusNow = () =>
        execFileSync(process.execPath, [HELPER, "status"], {
          env: {
            ...process.env,
            ...ISOLATED,
            KINETIC_HEAVY_LOCK_FILE: lock,
            KINETIC_TEST_MEMINFO: fake,
          },
          encoding: "utf8",
        });
      expect(b.err() + c.err()).not.toMatch(/waiting for memory/);
      expect(statusNow()).not.toMatch(/^memory\s/m);
      // the holder ends: both are short of memory, say so and are marked
      end(h.child);
      expect(await h.exited).toBe(0);
      await vi.waitFor(
        () => {
          expect(b.err(), `b: ${b.err()}\nc: ${c.err()}`).toMatch(
            /waiting for memory: 1000 MB available/,
          );
          expect(c.err(), `b: ${b.err()}\nc: ${c.err()}`).toMatch(
            /waiting for memory: 1000 MB available/,
          );
        },
        { timeout: 10_000 },
      );
      expect(statusNow()).toMatch(/^memory\s.*\n^memory\s/m);
      // memory frees: the first in line goes first; the second waits for it as a holder
      meminfo(6000);
      await vi.waitFor(() => expect(existsSync(b.marker)).toBe(true), { timeout: 10_000 });
      expect(existsSync(c.marker)).toBe(false);
      end(b.child);
      expect(await b.exited).toBe(0);
      await vi.waitFor(() => expect(existsSync(c.marker)).toBe(true), { timeout: 10_000 });
      end(c.child);
      expect(await c.exited).toBe(0);
    },
    40_000,
  );
  it.skipIf(process.platform !== "linux")(
    "a commit check or another job short of memory says so once and runs at once",
    async () => {
      for (const kind of ["commit", "other"]) {
        const a = contender(
          `mem-${kind}`,
          {
            KINETIC_HEAVY_LOCK_FILE: join(dir, `memory-${kind}.lock`),
            KINETIC_TEST_MEMINFO: meminfo(1000),
            KINETIC_MIN_MEM_MB: "5000",
          },
          HELPER,
          UNTIL_STDIN_ENDS,
          ["--kind", kind],
        );
        await vi.waitFor(() => expect(existsSync(a.marker)).toBe(true), { timeout: 10_000 });
        end(a.child);
        expect(await a.exited).toBe(0);
        expect(
          a.err().match(/memory is short: 1000 MB available, .* needs 5000 MB; going on/g),
        ).toHaveLength(1);
        expect(a.err()).not.toMatch(/waiting for memory/);
      }
    },
    20_000,
  );
  it.skipIf(process.platform !== "linux")(
    "gives up after the longest wait, naming memory, and runs nothing",
    async () => {
      const a = contender(
        "mem-c",
        {
          KINETIC_HEAVY_LOCK_FILE: join(dir, "memory-c.lock"),
          KINETIC_TEST_MEMINFO: meminfo(1000),
          KINETIC_MIN_MEM_MB: "5000",
          KINETIC_HEAVY_LOCK_WAIT_S: "1",
        },
        HELPER,
        UNTIL_STDIN_ENDS,
        SUITE,
      );
      expect(await a.exited).toBe(75);
      expect(a.err()).toMatch(/gave up after \d+ s waiting for memory: 1000 MB available/);
      expect(existsSync(a.marker)).toBe(false);
    },
    20_000,
  );
});

/** Code for a helper process that runs until its stdin closes. */
const UNTIL_STDIN_ENDS = `process.stdin.resume(); process.stdin.on("end", () => process.exit(0));`;
/** Code for a helper process that runs until it is killed, as real commands do (npm, vitest). */
const UNTIL_KILLED = "setInterval(() => {}, 1000);";

/**
 * Starts the helper around a child that writes its pid to `name`, then runs `body` (by default
 * until its stdin closes).
 */
function contender(
  name: string,
  env: Record<string, string | undefined> = {},
  helper = HELPER,
  body = UNTIL_STDIN_ENDS,
  args: string[] = [],
) {
  const marker = join(dir, name);
  const script = `${writeMarker(marker)} ${body}`;
  const base: Record<string, string | undefined> = { ...process.env };
  delete base.CI;
  delete base.KINETIC_HEAVY_LOCK_HELD;
  const child = spawn(process.execPath, [helper, ...args, process.execPath, "-e", script], {
    env: { ...base, ...ISOLATED, ...env },
    stdio: ["pipe", "pipe", "pipe"],
  });
  let err = "";
  child.stderr?.on("data", (d) => {
    err += d;
  });
  const exited = new Promise<number | null>((r) => child.on("exit", (c) => r(c)));
  return { child, marker, err: () => err, exited };
}

const LOCK = join(dir, "heavy.lock");
const PRIORITY = join(dir, "priority");
// a fresh, empty PR cache: no test runs gh or touches the user's own cache or list
const CACHE_HOME = join(dir, "cache");
mkdirSync(join(CACHE_HOME, "kinetic"), { recursive: true });
writeFileSync(
  join(CACHE_HOME, "kinetic", "open-prs.json"),
  JSON.stringify({ fetchedAt: Date.now(), attemptedAt: Date.now(), branches: [] }),
);
const ISOLATED = {
  KINETIC_HEAVY_LOCK_FILE: LOCK,
  KINETIC_HEAVY_LOCK_PRIORITY: PRIORITY,
  XDG_CACHE_HOME: CACHE_HOME, // the memory wait has its own tests; these must not wait on the machine's memory
  KINETIC_MIN_MEM_MB: "0",
};
const end = (c: ChildProcess) => c.stdin?.end();
describe("heavy-lock CLI (flock)", () => {
  it.skipIf(process.platform !== "linux")(
    "a second contender waits, prints the holder, then runs",
    async () => {
      const a = contender("a");
      await vi.waitFor(() => expect(existsSync(a.marker)).toBe(true), { timeout: 10_000 });
      const b = contender("b");
      await vi.waitFor(() => expect(b.err()).toMatch(/waiting for another Kinetic test run/), {
        timeout: 10_000,
      });
      expect(b.err()).toContain(`(pid ${a.child.pid}, ${CHECKOUT})`);
      expect(b.err().match(/waiting/g)).toHaveLength(1);
      expect(existsSync(b.marker)).toBe(false);
      end(a.child);
      expect(await a.exited).toBe(0);
      await vi.waitFor(() => expect(existsSync(b.marker)).toBe(true), { timeout: 10_000 });
      end(b.child);
      expect(await b.exited).toBe(0);
    },
    30_000,
  );

  it.skipIf(process.platform !== "linux")(
    "a later waiter listed higher in the priority list goes before an earlier one",
    async () => {
      // two checkouts with their own copy of the script: folders "co-low" and "co-high"
      const copy = (name: string) => {
        const scripts = join(dir, name, "scripts");
        mkdirSync(scripts, { recursive: true });
        for (const f of ["heavy-lock.mjs", "is-main.mjs"])
          copyFileSync(join(HERE, "..", f), join(scripts, f));
        return join(scripts, "heavy-lock.mjs");
      };
      writeFileSync(PRIORITY, "# controller's order\nco-high  # needed by: nothing\n");
      try {
        const a = contender("prio-a");
        await vi.waitFor(() => expect(existsSync(a.marker)).toBe(true), { timeout: 10_000 });
        const low = contender("prio-low", {}, copy("co-low"));
        await vi.waitFor(() => expect(low.err()).toMatch(/waiting for .* \(1st in line\)/), {
          timeout: 10_000,
        });
        const high = contender("prio-high", {}, copy("co-high"));
        await vi.waitFor(() => expect(high.err()).toMatch(/\(1st in line\)/), { timeout: 10_000 });
        // the earlier waiter has seen the later one go ahead of it: it no longer tries the lock
        await vi.waitFor(() => expect(low.err()).toMatch(/2nd in line\)/), { timeout: 10_000 });
        const queue = execFileSync(process.execPath, [HELPER, "--queue"], {
          env: { ...process.env, ...ISOLATED },
          encoding: "utf8",
        });
        expect(
          queue
            .trim()
            .split("\n")
            .map((l) => l.split(/\s+/).slice(0, 3).join(" ")),
        ).toEqual([`running ${basename(CHECKOUT)} other`, "1st co-high other", "2nd co-low other"]);
        end(a.child);
        expect(await a.exited).toBe(0);
        await vi.waitFor(() => expect(existsSync(high.marker)).toBe(true), { timeout: 10_000 });
        expect(existsSync(low.marker)).toBe(false);
        end(high.child);
        expect(await high.exited).toBe(0);
        await vi.waitFor(() => expect(existsSync(low.marker)).toBe(true), { timeout: 10_000 });
        end(low.child);
        expect(await low.exited).toBe(0);
        expect(existsSync(join(`${LOCK}.waiters`, `${low.child.pid}.json`))).toBe(false);
      } finally {
        rmSync(PRIORITY, { force: true });
      }
    },
    30_000,
  );

  it.skipIf(process.platform !== "linux")(
    "does not deadlock when run inside itself",
    async () => {
      const base: Record<string, string | undefined> = { ...process.env };
      delete base.CI;
      delete base.KINETIC_HEAVY_LOCK_HELD;
      const child = spawn(
        process.execPath,
        [HELPER, process.execPath, HELPER, process.execPath, "-e", "process.exit(7)"],
        {
          env: { ...base, ...ISOLATED, KINETIC_HEAVY_LOCK_FILE: join(dir, "nested.lock") },
          stdio: "ignore",
        },
      );
      const code = await new Promise((r) => child.on("exit", r));
      expect(code).toBe(7); // the inner command ran and its exit code came through both
    },
    30_000,
  );

  it.skipIf(process.platform !== "linux")(
    "in CI it never waits",
    async () => {
      const a = contender("ci-a");
      await vi.waitFor(() => expect(existsSync(a.marker)).toBe(true), { timeout: 10_000 });
      const b = contender("ci-b", { CI: "true" });
      // the holder lets the lock go once the command's group is gone (a moment after)
      await vi.waitFor(() => expect(existsSync(b.marker)).toBe(true), { timeout: 10_000 });
      // the dead owner is never named as the one being waited for
      expect(b.err()).not.toContain(`pid ${a.child.pid},`);
      end(b.child);
      end(a.child);
      expect(await b.exited).toBe(0);
      expect(await a.exited).toBe(0);
    },
    30_000,
  );

  it.skipIf(process.platform !== "linux")(
    "repeats the waiting line, and gives up after the maximum wait without running",
    async () => {
      const a = contender("max-a");
      await vi.waitFor(() => expect(existsSync(a.marker)).toBe(true), { timeout: 10_000 });
      const b = contender("max-b", {
        KINETIC_HEAVY_LOCK_WAIT_S: "3",
        KINETIC_HEAVY_LOCK_REPORT_S: "1",
      });
      const code = await b.exited;
      expect(code).toBe(75);
      expect(b.err()).toMatch(
        /still waiting for another Kinetic test run \(pid \d+, .*\) to finish \(\d+ s so far, 1st in line\)/,
      );
      expect(b.err()).toMatch(/gave up after 3 s/);
      expect(b.err()).not.toMatch(/no-verify/);
      expect(existsSync(b.marker)).toBe(false);
      end(a.child);
      expect(await a.exited).toBe(0);
    },
    30_000,
  );

  it.skipIf(process.platform !== "linux")(
    "removes its holder record on release",
    async () => {
      const a = contender("rel-a");
      await vi.waitFor(() => expect(existsSync(a.marker)).toBe(true), { timeout: 10_000 });
      expect(JSON.parse(readFileSync(`${LOCK}.holder.json`, "utf8")).pid).toBe(a.child.pid);
      end(a.child);
      expect(await a.exited).toBe(0);
      expect(existsSync(`${LOCK}.holder.json`)).toBe(false);
    },
    30_000,
  );

  it.skipIf(process.platform !== "linux")(
    "removes its holder record when a process that took the lock exits without releasing",
    async () => {
      const base: Record<string, string | undefined> = { ...process.env };
      delete base.CI;
      delete base.KINETIC_HEAVY_LOCK_HELD;
      const lock = join(dir, "exit.lock");
      const script = `import(${JSON.stringify(HELPER)}).then(async (h) => { await h.acquireHeavyLock(); process.exit(0); });`;
      const child = spawn(process.execPath, ["-e", script], {
        env: { ...base, ...ISOLATED, KINETIC_HEAVY_LOCK_FILE: lock },
        stdio: "ignore",
      });
      expect(await new Promise((r) => child.on("exit", r))).toBe(0);
      expect(existsSync(lock)).toBe(true);
      expect(existsSync(`${lock}.holder.json`)).toBe(false);
    },
    30_000,
  );

  it.skipIf(process.platform !== "linux")(
    "when the lock owner is SIGKILLed, its command dies too and the lock is free",
    async () => {
      // not ended by its stdin closing with the owner: only the lock's guard can end it
      const a = contender("kill-a", {}, HELPER, UNTIL_KILLED);
      const commandPid = await waitForMarker(a.marker);
      expect(alive(commandPid)).toBe(true);
      a.child.kill("SIGKILL");
      await a.exited;
      await vi.waitFor(() => expect(alive(commandPid)).toBe(false), { timeout: 15_000 });
      const b = contender("kill-b");
      // the holder lets the lock go once the command's group is gone (a moment after)
      await vi.waitFor(() => expect(existsSync(b.marker)).toBe(true), { timeout: 10_000 });
      // the dead owner is never named as the one being waited for
      expect(b.err()).not.toContain(`pid ${a.child.pid},`);
      end(b.child);
      expect(await b.exited).toBe(0);
    },
    30_000,
  );

  it.skipIf(process.platform !== "linux")(
    "when the lock owner is SIGKILLed after starting its command but before guarding it, the command never runs",
    async () => {
      // The owner stops itself between starting the command and handing its process group to
      // the holder (a busy machine can pause it there for any time), then is SIGKILLed.
      const base: Record<string, string | undefined> = { ...process.env };
      delete base.CI;
      delete base.KINETIC_HEAVY_LOCK_HELD;
      const marker = join(dir, "unguarded-a");
      const command = `${writeMarker(marker)} ${UNTIL_KILLED}`;
      const script =
        `import(${JSON.stringify(HELPER)}).then(async (h) => {` +
        ` const lock = await h.acquireHeavyLock();` +
        ` await h.runCommand(${JSON.stringify([process.execPath, "-e", command])}, lock,` +
        ` { beforeGuard: () => process.kill(process.pid, "SIGSTOP") }); });`;
      const owner = spawn(process.execPath, ["--input-type=module", "-e", script], {
        env: { ...base, ...ISOLATED },
        stdio: ["pipe", "ignore", "ignore"],
      });
      const ownerExited = new Promise((r) => owner.on("exit", r));
      await vi.waitFor(() => expect(procState(owner.pid)).toBe("T"), { timeout: 10_000 });
      // the lock's holder (the sh with the lock on fd 9) and the command (named by its marker)
      const kids = childrenOf(owner.pid as number);
      const holder = kids.filter((pid) => cmdline(pid).includes("exec 9>>"));
      const cmd = kids.filter((pid) => cmdline(pid).includes(marker));
      expect(holder).toHaveLength(1);
      expect(cmd).toHaveLength(1);
      const started = [...holder, ...cmd];
      const seen = started.map(see);
      try {
        owner.kill("SIGKILL");
        await ownerExited;
        await vi.waitFor(() => expect(started.filter(alive)).toEqual([]), { timeout: 10_000 });
        // it never ran, so it never ran unguarded (nor unlocked: the lock went with the owner)
        expect(existsSync(marker)).toBe(false);
        const b = contender("unguarded-b");
        await vi.waitFor(() => expect(existsSync(b.marker)).toBe(true), { timeout: 10_000 });
        end(b.child);
        expect(await b.exited).toBe(0);
      } finally {
        for (const p of seen) killSeen(p);
        owner.stdin?.end();
      }
    },
    30_000,
  );

  it.skipIf(process.platform !== "linux")(
    "when the lock's holder cannot be told the command's group, the command never runs",
    async () => {
      // The holder dies after the lock is taken, so guard() cannot reach it (EPIPE).
      const base: Record<string, string | undefined> = { ...process.env };
      delete base.CI;
      delete base.KINETIC_HEAVY_LOCK_HELD;
      const marker = join(dir, "noguard-a");
      const command = `${writeMarker(marker)} ${UNTIL_KILLED}`;
      const script = `
        import(${JSON.stringify(HELPER)}).then(async (h) => {
          const fs = await import("node:fs");
          const lock = await h.acquireHeavyLock();
          const kids = fs.readdirSync("/proc/self/task").flatMap((t) =>
            fs.readFileSync("/proc/self/task/" + t + "/children", "utf8").split(" ").filter(Boolean));
          const holder = Number(kids.find((p) => fs.readFileSync("/proc/" + p + "/cmdline", "utf8").includes("exec 9>>")));
          process.kill(holder, "SIGKILL");
          while (fs.existsSync("/proc/" + holder)) await new Promise((r) => setTimeout(r, 20));
          await h.runCommand(${JSON.stringify([process.execPath, "-e", command])}, lock);
        });`;
      const owner = spawn(process.execPath, ["--input-type=module", "-e", script], {
        env: { ...base, ...ISOLATED },
        stdio: ["pipe", "ignore", "pipe"],
      });
      let err = "";
      owner.stderr?.on("data", (d) => {
        err += d;
      });
      const code = await new Promise((r) => owner.on("exit", r));
      expect(code).not.toBe(0);
      expect(err).toMatch(/holder is gone, so it was not run/);
      expect(existsSync(marker)).toBe(false);
    },
    30_000,
  );

  /** The lock taken in this test process, on the test's own lock file. */
  const ownLock = (name: string) => {
    const env: Record<string, string | undefined> = { ...process.env, ...ISOLATED };
    delete env.CI;
    delete env.KINETIC_HEAVY_LOCK_HELD;
    env.KINETIC_HEAVY_LOCK_FILE = join(dir, `${name}.lock`);
    return heavy.acquireHeavyLock({ env, log: () => {} });
  };

  it.skipIf(process.platform !== "linux")(
    "guard refuses what is not a process group (0 and 1 would mean every process)",
    async () => {
      const lock = await ownLock("guard-bad");
      try {
        for (const bad of [0, 1, -5, 1.5, Number.NaN]) expect(await lock.guard(bad)).toBe(false);
      } finally {
        await lock.release();
      }
    },
    30_000,
  );

  it.skipIf(process.platform !== "linux")(
    "a released lock guards nothing, so spawnGuarded never runs its command (the memory wait lets one go)",
    async () => {
      const lock = await ownLock("released");
      await lock.release();
      const marker = join(dir, "released-cmd");
      const { child, started } = heavy.spawnGuarded(
        lock,
        process.execPath,
        ["-e", writeMarker(marker)],
        { stdio: "ignore" },
      );
      const code = await new Promise((r) => child.on("exit", r));
      expect(await started).toBe(false);
      expect(code).not.toBe(0);
      expect(existsSync(marker)).toBe(false);
    },
    30_000,
  );

  it.skipIf(process.platform !== "linux")(
    "the stop-before-guard test seam never reaches a guarded child",
    async () => {
      const lock = await ownLock("seam");
      const marker = join(dir, "seam-env");
      try {
        const { child, started } = heavy.spawnGuarded(
          lock,
          process.execPath,
          [
            "-e",
            markerCode(
              marker,
              "JSON.stringify({ seam: process.env.KINETIC_TEST_STOP_BEFORE_GUARD ?? null })",
            ),
          ],
          { stdio: "ignore", env: { ...process.env, KINETIC_TEST_STOP_BEFORE_GUARD: "7" } },
          { beforeGuard: () => {} },
        );
        const exited = new Promise((r) => child.on("exit", r));
        expect(await started).toBe(true);
        expect(await exited).toBe(0);
        expect(jsonMarker(marker)).toEqual({ seam: null });
      } finally {
        await lock.release();
      }
    },
    30_000,
  );

  it.skipIf(process.platform !== "linux")(
    "an in-process owner SIGKILLed: every group it guarded dies; one it let go, or whose number another process has, does not (#163)",
    async () => {
      const base: Record<string, string | undefined> = { ...process.env };
      delete base.CI;
      delete base.KINETIC_HEAVY_LOCK_HELD;
      const [ma, mb, mc, md] = ["groups-a", "groups-b", "groups-c", "groups-d"].map((n) =>
        join(dir, n),
      ) as [string, string, string, string];
      const cmd = (m: string) => JSON.stringify(["-e", `${writeMarker(m)} ${UNTIL_KILLED}`]);
      const script = `
        import(${JSON.stringify(HELPER)}).then(async (h) => {
          const { spawn } = await import("node:child_process");
          const lock = await h.acquireHeavyLock();
          h.spawnGuarded(lock, process.execPath, ${cmd(ma)}, { stdio: "ignore" });
          h.spawnGuarded(lock, process.execPath, ${cmd(mb)}, { stdio: "ignore" });
          // guarded, then let go: the holder must forget it
          const c = spawn(process.execPath, ${cmd(mc)}, { stdio: "ignore", detached: true });
          await lock.guard(c.pid);
          await lock.unguard(c.pid);
          // guarded as another process (a leader start it never had): as if its number was reused
          const d = spawn(process.execPath, ${cmd(md)}, { stdio: "ignore", detached: true });
          await lock.guard(d.pid, "1");
          setInterval(() => {}, 1000);
        });`;
      const owner = spawn(process.execPath, ["--input-type=module", "-e", script], {
        env: { ...base, ...ISOLATED },
        stdio: ["pipe", "ignore", "ignore"],
      });
      const ownerExited = new Promise((r) => owner.on("exit", r));
      const seen: Seen[] = [];
      try {
        for (const m of [ma, mb, mc, md]) seen.push(see(await waitForMarker(m)));
        const [a, b, c, d] = seen.map((p) => p.pid) as [number, number, number, number];
        owner.kill("SIGKILL");
        await ownerExited;
        await vi.waitFor(() => expect([a, b].filter(alive)).toEqual([]), { timeout: 15_000 });
        // the lock is free once they are gone, and the let-go group was never signalled
        const next = contender("groups-next");
        await waitForMarker(next.marker);
        end(next.child);
        expect(await next.exited).toBe(0);
        expect(alive(c)).toBe(true);
        expect(alive(d)).toBe(true);
      } finally {
        for (const p of seen) killSeen(p);
        owner.kill("SIGKILL");
      }
    },
    40_000,
  );

  it.skipIf(process.platform !== "linux")(
    "refuses a lock path that is a symlink",
    async () => {
      const target = join(dir, "elsewhere");
      writeFileSync(target, "");
      const link = join(dir, "link.lock");
      symlinkSync(target, link);
      const c = contender("link-a", { KINETIC_HEAVY_LOCK_FILE: link });
      expect(await c.exited).not.toBe(0);
      expect(c.err()).toMatch(/symlink/);
      expect(existsSync(c.marker)).toBe(false);
    },
    30_000,
  );
});

describe("winSpawn (how the CLI starts its command on Windows)", () => {
  const { winSpawn } = heavy;
  const env = { PATH: "C:\\node;C:\\bin", PATHEXT: ".COM;.EXE;.BAT;.CMD" };
  const on =
    (...files: string[]) =>
    (p: string) =>
      files.includes(p);

  it("starts a program directly, so its arguments reach it unchanged", () => {
    const exe = "C:\\Program Files\\nodejs\\node.exe";
    const plan = winSpawn([exe, "-e", 'console.log("a b")'], env, on(exe));
    expect(plan).toEqual({ file: exe, args: ["-e", 'console.log("a b")'], shell: false });
  });
  it("finds a bare name on PATH with PATHEXT", () => {
    const plan = winSpawn(["node", "x.js"], env, on("C:\\node\\node.EXE"));
    expect(plan).toEqual({ file: "C:\\node\\node.EXE", args: ["x.js"], shell: false });
  });
  it("runs a .cmd shim (npm) through cmd.exe, quoted", () => {
    // the extensionless npm next to it is a shell script, which Windows does not run
    const files = on("C:\\node\\npm", "C:\\node\\npm.CMD");
    const plan = winSpawn(["npm", "run", "check:fast:steps"], env, files);
    expect(plan).toEqual({ file: '"C:\\node\\npm.CMD" run check:fast:steps', shell: true });
  });
  it("refuses a .cmd argument that cmd.exe would reinterpret, instead of running it wrongly", () => {
    for (const bad of ["a b", "a&b", "%PATH%", 'say "hi"', "a|b", "a\nb"]) {
      expect(() => winSpawn(["npm", "run", bad], env, on("C:\\node\\npm.CMD"))).toThrow(
        /cannot pass/,
      );
    }
  });
  it("says what to do instead when it refuses", () => {
    expect(() => winSpawn(["npm", "run", "a b"], env, on("C:\\node\\npm.CMD"))).toThrow(
      /only ASCII letters, digits and -\._:\/\\=@\+.*Run the command directly/,
    );
  });
  it("reads a PATH entry written in quotes", () => {
    const quoted = { ...env, PATH: '"C:\\Quoted Dir";C:\\bin' };
    const plan = winSpawn(["tool", "x"], quoted, on("C:\\Quoted Dir\\tool.EXE"));
    expect(plan).toEqual({ file: "C:\\Quoted Dir\\tool.EXE", args: ["x"], shell: false });
  });
  it("treats a .bat or .cmd it cannot find as a shim: same rules, same clear refusal", () => {
    expect(winSpawn(["X.BAT", "run"], env, on())).toEqual({ file: '"X.BAT" run', shell: true });
    expect(() => winSpawn(["X.bat", "a&b"], env, on())).toThrow(/cannot pass/);
  });
  it("leaves a name it cannot find to spawn, which reports it", () => {
    expect(winSpawn(["nope", "a"], env, on())).toEqual({ file: "nope", args: ["a"], shell: false });
  });
});

describe("heavy-lock CLI on Windows (no flock: unlocked by design)", () => {
  const base = (): Record<string, string | undefined> => {
    const e: Record<string, string | undefined> = { ...process.env };
    delete e.CI;
    delete e.KINETIC_HEAVY_LOCK_HELD;
    e.KINETIC_MIN_MEM_MB = "0"; // the memory wait has its own tests
    return e;
  };
  const runCli = (args: string[]) =>
    new Promise<{ code: number | null; out: string; err: string }>((ok) => {
      const c = spawn(process.execPath, [HELPER, ...args], { env: base() });
      let out = "";
      let err = "";
      c.stdout.on("data", (d) => {
        out += d;
      });
      c.stderr.on("data", (d) => {
        err += d;
      });
      c.on("exit", (code) => ok({ code, out, err }));
    });

  it.runIf(process.platform === "win32")(
    "runs the command with its arguments intact, says it is unlocked once, passes the exit code",
    async () => {
      // node's own path has a space on the runners (C:\Program Files\nodejs\node.exe)
      const script =
        'console.log(JSON.stringify(["a b", process.env.KINETIC_HEAVY_LOCK_HELD])); process.exit(7)';
      const r = await runCli([process.execPath, HELPER, process.execPath, "-e", script]);
      expect(r.code).toBe(7);
      expect(JSON.parse(r.out.trim())).toEqual(["a b", "unlocked"]);
      expect(r.err.match(/Windows has no flock/g)).toHaveLength(1);
    },
    30_000,
  );

  it.runIf(process.platform === "win32")(
    "runs an npm script through npm.cmd",
    async () => {
      const r = await runCli(["npm", "--version"]);
      expect(r.code).toBe(0);
      expect(r.out.trim()).toMatch(/^\d+\.\d+\.\d+/);
    },
    30_000,
  );
});
