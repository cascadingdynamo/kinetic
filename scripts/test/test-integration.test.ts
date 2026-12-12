import { appendFileSync, readdirSync, readFileSync } from "node:fs";
import { basename, delimiter, join } from "node:path";
import { describe, expect, it } from "vitest";
import { rendererLoss } from "../../apps/desktop/test/integration/renderer-loss.js";
// @ts-expect-error plain .mjs script
import { MEMORY_MB } from "../heavy-lock.mjs";
// @ts-expect-error plain .mjs script
import * as wrapper from "../test-integration.mjs";

const RUN_NOTES_REPORTER = join(import.meta.dirname, "run-notes-reporter.ts");

const {
  XVFB_SERVER_ARGS,
  chooseDisplay,
  runnerMarks,
  exitCodeFor,
  findOnPath,
  killRecorded,
  kwinEnv,
  xvfbEnv,
  reapStale,
  rendererLossSummary,
  lostFiles,
  runNotes,
  splitArgs,
  runKind,
  runWithOomRetry,
  handleSignal,
  resetSignalsForTest,
  signalOwner,
  removeScratch,
  recordsTime,
  oomRetry,
  OUTSIDE_LOSS,
  retryArgs,
  withReport,
  capWorkers,
  planPasses,
  PASS_VAR,
  FILES_RAN_VAR,
  runPasses,
  isAloneFile,
  runtimeIsPrivate,
  validPid,
  writeState,
} = wrapper;

const tools = { kwin: "/usr/bin/kwin_wayland", xvfb: null };
const base = {
  platform: "linux",
  env: { XDG_RUNTIME_DIR: "/run/user/1000" },
  tools,
  runtimePrivate: true,
};

describe("capWorkers: a run opens as many test apps at once as the memory fits (#217)", () => {
  const at = (availableMb: number, extra: string[] = ["a.test.ts"], o = {}) =>
    capWorkers(extra, {
      mode: "flock",
      availableMb,
      totalMb: 10_000,
      defaultWorkers: 7,
      env: {},
      platform: "linux",
      ...o,
    });
  it("caps vitest's workers at the apps that fit, and says so", () => {
    const r = at(1000 + MEMORY_MB.run + 2 * MEMORY_MB.app);
    expect(r.extra).toEqual(["a.test.ts", "--maxWorkers=2"]);
    expect(r.line).toMatch(/opens at most 2 test apps at once \(of 7\)/);
    // never fewer than one: a run that has the lock always runs
    expect(at(0).extra).toEqual(["a.test.ts", "--maxWorkers=1"]);
  });
  it("leaves the arguments alone with room for all, in CI, or with workers already set", () => {
    expect(at(100_000)).toEqual({ extra: ["a.test.ts"], line: null });
    expect(at(0, ["a.test.ts"], { mode: "skip" })).toEqual({ extra: ["a.test.ts"], line: null });
    expect(at(0, ["--maxWorkers=3"]).extra).toEqual(["--maxWorkers=3"]);
    expect(at(0, ["a.test.ts"], { env: { KINETIC_MIN_MEM_MB: "0" } }).line).toBeNull();
  });
  it("on Windows (no out-of-memory killer) only says memory is short, never caps", () => {
    const r = at(1000 + MEMORY_MB.run + 2 * MEMORY_MB.app, ["a.test.ts"], { platform: "win32" });
    expect(r.extra).toEqual(["a.test.ts"]);
    expect(r.line).toMatch(/opens them all/);
  });
});

describe("planPasses: files named *.alone.test.ts run after the rest, one at a time (#297)", () => {
  const together = { [PASS_VAR]: "together" };
  const alone = { [PASS_VAR]: "alone" };
  const names = (passes: { name: string }[]) => passes.map((p) => p.name);
  it("knows an alone file by its name", () => {
    expect(isAloneFile("app-timeline-frames.alone.test.ts")).toBe(true);
    expect(isAloneFile("sub/x.alone.test.ts")).toBe(true);
    expect(isAloneFile("app-timeline.test.ts")).toBe(false);
    expect(isAloneFile("alone.test.ts")).toBe(false);
  });
  it("a full run: the rest, then the alone files with no file parallelism; vitest picks each pass's files", () => {
    expect(planPasses(["--silent=false"])).toEqual([
      { name: "together", args: ["--silent=false"], vars: together },
      { name: "alone", args: ["--silent=false", "--no-file-parallelism"], vars: alone },
    ]);
  });
  it("gives both passes the run's filters unchanged: vitest matches them, not the runner", () => {
    // case and an absolute folder are vitest's to read (#318 review, I1)
    for (const f of ["App-Timeline", "/home/u/kinetic/apps/desktop/test/integration/"]) {
      const passes = planPasses([f]);
      expect(names(passes)).toEqual(["together", "alone"]);
      expect(passes[0].args).toEqual([f]);
      expect(passes[1].args).toEqual([f, "--no-file-parallelism"]);
    }
  });
  it("a line filter goes only to the pass whose files hold it: vitest refuses one for a file a pass leaves out (R1)", () => {
    const frames = "apps/desktop/test/integration/app-timeline-frames.alone.test.ts:40";
    expect(planPasses([frames])).toEqual([
      { name: "alone", args: [frames, "--no-file-parallelism"], vars: alone },
    ]);
    const plain = "apps/desktop/test/integration/app-timeline.test.ts:12";
    expect(planPasses([plain])).toEqual([{ name: "together", args: [plain], vars: together }]);
    const both = planPasses(["app-look", frames]);
    expect(both[0].args).toEqual(["app-look"]);
    expect(both[1].args).toEqual(["app-look", frames, "--no-file-parallelism"]);
  });
  it("puts the filters first, so no bare flag before them takes one as its value", () => {
    const [first, second] = planPasses(["app-look", "--bail"]);
    expect(first.args).toEqual(["app-look", "--bail"]);
    expect(second.args).toEqual(["app-look", "--bail", "--no-file-parallelism"]);
    expect(splitArgs(second.args).filters).toEqual(["app-look"]);
  });
  it("the alone pass keeps the options but no worker cap, and writes its report beside the first", () => {
    const [, second] = planPasses([
      "-t",
      "plays",
      "--maxWorkers=2",
      "--maxWorkers",
      "3",
      "--outputFile.json=t/timing.json",
    ]);
    expect(second.args).toEqual([
      "-t",
      "plays",
      "--outputFile.json=t/timing.alone.json",
      "--no-file-parallelism",
    ]);
    const [, bare] = planPasses(["--outputFile.json", "timing.json"]);
    expect(bare.args.slice(0, 2)).toEqual(["--outputFile.json", "timing.alone.json"]);
  });
  it("the alone pass writes every kind of report file beside the first's (M3)", () => {
    const [, second] = planPasses([
      "--outputFile=r.xml",
      "--outputFile.junit=t/j.xml",
      "--outputFile.html",
      "out/index",
      "a",
    ]);
    expect(second.args.slice(0, 5)).toEqual([
      "a",
      "--outputFile=r.alone.xml",
      "--outputFile.junit=t/j.alone.xml",
      "--outputFile.html",
      "out/index.alone",
    ]);
  });
  it("a balanced shard, whose files the runner chose, runs only the passes its files need", () => {
    const shard = ["apps/desktop/test/integration/a.test.ts"];
    expect(names(planPasses(shard, { shard: ["a.test.ts"] }))).toEqual(["together"]);
    expect(names(planPasses(shard, { shard: ["f.alone.test.ts"] }))).toEqual(["alone"]);
    expect(names(planPasses(shard, { shard: ["a.test.ts", "f.alone.test.ts"] }))).toEqual([
      "together",
      "alone",
    ]);
  });
});

describe("runPasses: one run, its passes in turn (#297)", () => {
  const quiet = { log: () => {}, platform: "linux" };
  /** A launch that notes a file as run, as files-ran.ts does in a test app's vitest. */
  const ran =
    (code = 0) =>
    async (_args: string[], vars: Record<string, string>) => {
      appendFileSync(vars[FILES_RAN_VAR] ?? "", "x.test.ts\n");
      return code;
    };
  it("runs the alone pass after the rest, even when the rest failed, and fails if either does", async () => {
    const seen: { args: string[]; pass: string | undefined }[] = [];
    const codes = [1, 0];
    const r = await runPasses(
      async (args: string[], vars: Record<string, string>) => {
        seen.push({ args, pass: vars[PASS_VAR] });
        return codes.shift();
      },
      [],
      "skip",
      quiet,
    );
    expect(seen).toEqual([
      { args: [], pass: "together" },
      { args: ["--no-file-parallelism"], pass: "alone" },
    ]);
    expect(r.code).toBe(1);
    expect((await runPasses(async () => 0, [], "skip", quiet)).code).toBe(0);
    const late = [0, 3];
    expect((await runPasses(async () => late.shift(), [], "skip", quiet)).code).toBe(3);
    removeScratch();
  });
  it("fails a run whose filters no pass found a file for, instead of passing having run nothing (R1)", async () => {
    const lines: string[] = [];
    const r = await runPasses(async () => 0, ["nothing-like-it"], "skip", {
      ...quiet,
      log: (l: string) => lines.push(l),
    });
    expect(r.code).toBe(1);
    expect(lines.at(-1)).toMatch(/no integration test file matches nothing-like-it/);
    // a file ran in either pass: the run passes
    expect((await runPasses(ran(), ["app-look"], "skip", quiet)).code).toBe(0);
    // no filters, nothing found: vitest's own passWithNoTests stands
    expect((await runPasses(async () => 0, [], "skip", quiet)).code).toBe(0);
    // a failed pass keeps its own code
    expect((await runPasses(async () => 2, ["x"], "skip", quiet)).code).toBe(2);
    removeScratch();
  });
  it("a signal during the first pass ends the run with the signal's code, not 0 (M5)", async () => {
    resetSignalsForTest();
    signalOwner(() => {});
    let calls = 0;
    const r = await runPasses(
      async () => {
        calls++;
        handleSignal("SIGTERM");
        return 0;
      },
      [],
      "skip",
      quiet,
    );
    resetSignalsForTest();
    removeScratch();
    expect(calls).toBe(1);
    expect(r.code).toBe(143);
  });
  it("says which files run alone before it starts them", async () => {
    const lines: string[] = [];
    await runPasses(async () => 0, [], "skip", { ...quiet, log: (l: string) => lines.push(l) });
    expect(lines).toEqual([expect.stringMatching(/one at a time.*\*\.alone\.test\.ts/)]);
    lines.length = 0;
    await runPasses(async () => 0, ["apps/desktop/test/integration/f.alone.test.ts"], "skip", {
      ...quiet,
      shard: ["f.alone.test.ts"],
      log: (l: string) => lines.push(l),
    });
    expect(lines[0]).toMatch(/one at a time.*: f\.alone\.test\.ts$/);
    removeScratch();
  });
});

describe("rendererLossSummary: the run says when the OOM killer took a renderer (#217)", () => {
  it("says nothing without losses", () => {
    expect(rendererLossSummary("")).toEqual([]);
    expect(rendererLossSummary(undefined)).toEqual([]);
  });
  it("counts the ends from outside (killed), names their files and the lowest memory seen", () => {
    const text = [
      JSON.stringify({
        file: "app-drag.test.ts",
        reason: "killed",
        exitCode: 15,
        availableMb: 180,
      }),
      JSON.stringify({ file: "app-drag.test.ts", reason: "killed", exitCode: 9, availableMb: 140 }),
      "not json",
      JSON.stringify({ file: "app-go-to-frame.test.ts", reason: "killed", exitCode: 9 }),
      // a crash is the renderer's own failure, never counted as the machine's
      JSON.stringify({ file: "app-layout.test.ts", reason: "crashed", exitCode: 11 }),
      JSON.stringify({ file: "app-layout.test.ts", reason: "oom", exitCode: 9 }),
      "",
    ].join("\n");
    const [line] = rendererLossSummary(text);
    expect(line).toMatch(
      /^3 test app renderers were ended from outside the tests \(140 MB of memory available at the lowest\)/,
    );
    expect(line).toMatch(/out-of-memory killer/);
    expect(line).toMatch(/failures in app-drag\.test\.ts, app-go-to-frame\.test\.ts say nothing/);
    expect(line).not.toMatch(/app-layout/);
    expect(rendererLossSummary(JSON.stringify({ reason: "crashed", exitCode: 11 }))).toEqual([]);
  });
});

describe("runnerMarks: what tells the tests they were started here (#154)", () => {
  it("always the runner's mark; the real-display mark only when asked for", () => {
    expect(runnerMarks()).toEqual({ KINETIC_TEST_RUNNER: "1" });
    expect(runnerMarks(true)).toEqual({ KINETIC_TEST_RUNNER: "1", KINETIC_VDISPLAY_REAL: "1" });
  });
});

describe("chooseDisplay", () => {
  it("uses a private kwin on linux when available", () => {
    expect(chooseDisplay(base).mode).toBe("kwin");
  });
  it("runs CI and the opt-out directly unless xvfb is asked for", () => {
    expect(chooseDisplay({ ...base, env: { ...base.env, CI: "true" } }).mode).toBe("direct");
    expect(chooseDisplay({ ...base, env: { ...base.env, KINETIC_VDISPLAY: "0" } }).mode).toBe(
      "direct",
    );
  });
  it("uses xvfb when KINETIC_VDISPLAY=xvfb, even in CI (CI runs through this script)", () => {
    const x = { kwin: "/usr/bin/kwin_wayland", xvfb: "/usr/bin/xvfb-run" };
    const env = { ...base.env, CI: "true", KINETIC_VDISPLAY: "xvfb" };
    expect(chooseDisplay({ ...base, env, tools: x })).toEqual({ mode: "xvfb" });
  });
  it("fails loudly when KINETIC_VDISPLAY=xvfb and xvfb-run is missing", () => {
    const env = { ...base.env, CI: "true", KINETIC_VDISPLAY: "xvfb" };
    const r = chooseDisplay({ ...base, env, tools });
    expect(r.mode).toBe("fail");
    expect(r.notice).toMatch(/xvfb-run/);
  });
  it("does not nest", () => {
    const env = { ...base.env, KINETIC_VDISPLAY_ACTIVE: "1" };
    expect(chooseDisplay({ ...base, env }).mode).toBe("direct");
  });
  it("runs direct on windows and mac without a notice", () => {
    expect(chooseDisplay({ ...base, platform: "win32" })).toEqual({ mode: "direct" });
  });
  it("falls back to xvfb, then refuses: never a quiet run on the real screen (#154)", () => {
    const x = { kwin: null, xvfb: "/usr/bin/xvfb-run" };
    expect(chooseDisplay({ ...base, tools: x }).mode).toBe("xvfb");
    const none = chooseDisplay({ ...base, tools: { kwin: null, xvfb: null } });
    expect(none.mode).toBe("fail");
    expect(none.notice).toMatch(/no virtual display tool .*KINETIC_VDISPLAY=0/);
  });
  it("needs a runtime dir for kwin", () => {
    expect(chooseDisplay({ ...base, env: {}, tools }).mode).toBe("fail");
  });
  it("needs a private runtime dir for kwin (its run records are trusted)", () => {
    const shared = chooseDisplay({ ...base, runtimePrivate: false });
    expect(shared.mode).toBe("fail");
    expect(shared.notice).toMatch(/runtime folder/);
    const x = { kwin: "/usr/bin/kwin_wayland", xvfb: "/usr/bin/xvfb-run" };
    expect(chooseDisplay({ ...base, tools: x, runtimePrivate: false }).mode).toBe("xvfb");
  });
});

describe("XVFB_SERVER_ARGS", () => {
  it("keeps the X server from resetting when its last client leaves", () => {
    // Without -noreset a reset drops a client that is mid-connect: Electron then exits with
    // "The platform failed to initialize" (docs/guide/rendering.md, Tests).
    expect(XVFB_SERVER_ARGS.split(" ")).toContain("-noreset");
  });
  it("makes a screen larger than the biggest test window (2259x1271, 1280x1600)", () => {
    const m = /-screen 0 (\d+)x(\d+)x24/.exec(XVFB_SERVER_ARGS);
    expect(m).not.toBeNull();
    expect(Number(m?.[1])).toBeGreaterThan(2259);
    expect(Number(m?.[2])).toBeGreaterThan(1600);
  });
});

describe("runtimeIsPrivate", () => {
  it("is the user's own folder with no group or other access", () => {
    expect(runtimeIsPrivate({ uid: 1000, mode: 0o40700 }, 1000)).toBe(true);
    expect(runtimeIsPrivate({ uid: 1000, mode: 0o40750 }, 1000)).toBe(false);
    expect(runtimeIsPrivate({ uid: 1000, mode: 0o41777 }, 1000)).toBe(false);
    expect(runtimeIsPrivate({ uid: 0, mode: 0o40700 }, 1000)).toBe(false);
    expect(runtimeIsPrivate(null, 1000)).toBe(false);
    expect(runtimeIsPrivate({ uid: 1000, mode: 0o40700 }, undefined)).toBe(false);
  });
});

describe("writeState", () => {
  it("writes a temp file and renames it into place (a reader never sees half a record)", () => {
    const calls: string[] = [];
    writeState(
      "/r/kinetic-test-1.json",
      { a: 1 },
      {
        write: (p: string, t: string) => calls.push(`write ${p} ${t}`),
        rename: (a: string, b: string) => calls.push(`rename ${a} ${b}`),
        pid: 42,
      },
    );
    expect(calls).toEqual([
      'write /r/kinetic-test-1.json.42.tmp {"a":1}',
      "rename /r/kinetic-test-1.json.42.tmp /r/kinetic-test-1.json",
    ]);
  });
});

describe("kwinEnv", () => {
  it("says how a test file makes a private display of its own: kwin, its path and the size", () => {
    const e = kwinEnv({}, "s", "/usr/bin/kwin_wayland");
    expect(e.XDG_SESSION_TYPE).toBe("wayland");
    expect(e.KINETIC_VDISPLAY_KIND).toBe("kwin");
    expect(e.KINETIC_VDISPLAY_TOOL).toBe("/usr/bin/kwin_wayland");
    expect(e.KINETIC_VDISPLAY_SIZE).toMatch(/^\d+x\d+$/);
  });
  it("points at the private socket and drops DISPLAY", () => {
    const e = kwinEnv({ DISPLAY: ":0", WAYLAND_DISPLAY: "wayland-0", A: "1" }, "s");
    expect(e.WAYLAND_DISPLAY).toBe("s");
    expect(e.DISPLAY).toBeUndefined();
    expect(e.A).toBe("1");
  });
});

describe("xvfbEnv", () => {
  it("says how a test file makes a private X display of its own: Xvfb, its path and the size", () => {
    const e = xvfbEnv(
      { XDG_SESSION_TYPE: "wayland", WAYLAND_SOCKET: "7", WAYLAND_DISPLAY: "wayland-0", A: "1" },
      "/usr/bin/Xvfb",
    );
    expect(e.XDG_SESSION_TYPE).toBe("x11");
    expect(e.KINETIC_VDISPLAY_KIND).toBe("xvfb");
    expect(e.KINETIC_VDISPLAY_TOOL).toBe("/usr/bin/Xvfb");
    expect(e.KINETIC_VDISPLAY_SIZE).toMatch(/^\d+x\d+$/);
    expect(e.KINETIC_VDISPLAY_ACTIVE).toBe("1");
    expect(e.WAYLAND_DISPLAY).toBeUndefined();
    expect(e.WAYLAND_SOCKET).toBeUndefined();
    expect(e.A).toBe("1");
  });
  it("without an Xvfb to run, every app shares xvfb-run's display (no own display)", () => {
    expect(xvfbEnv({}, null).KINETIC_VDISPLAY_KIND).toBeUndefined();
  });
});

describe("cleanup helpers", () => {
  it("maps signals to shell exit codes", () => {
    expect(exitCodeFor(3, null)).toBe(3);
    expect(exitCodeFor(null, "SIGTERM")).toBe(143);
    expect(exitCodeFor(null, "SIGINT")).toBe(130);
  });
  it("forces the wayland ozone hint and drops a stale socket fd", () => {
    const e = kwinEnv(
      { XDG_SESSION_TYPE: "x11", ELECTRON_OZONE_PLATFORM_HINT: "x11", WAYLAND_SOCKET: "7" },
      "s",
    );
    expect(e.XDG_SESSION_TYPE).toBe("wayland");
    expect(e.ELECTRON_OZONE_PLATFORM_HINT).toBe("wayland");
    expect(e.WAYLAND_SOCKET).toBeUndefined();
  });
});

type Proc = { start: string; cmd: string; pgid?: number };
function world(
  files: Record<string, unknown>,
  procs: Record<number, Proc>,
  hasProc = true,
  envPids: number[] = [],
) {
  const kills: [number, string][] = [];
  const removed: string[] = [];
  const d = {
    hasProc,
    list: () => Object.keys(files),
    read: (p: string) => {
      const v = files[basename(p)];
      return typeof v === "string" ? v : JSON.stringify(v);
    },
    remove: (p: string) => removed.push(basename(p)),
    start: (pid: number) => procs[pid]?.start ?? null,
    pgid: (pid: number) => procs[pid]?.pgid ?? null,
    cmdline: (pid: number) => procs[pid]?.cmd ?? null,
    byEnv: (socket: string) => (socket === SOCK ? envPids : []),
    kill: (pid: number, sig: string) => void kills.push([pid, sig]),
    self: 10,
    parent: 11,
  };
  return { d, kills, removed };
}
const SOCK = "kinetic-test-5-abc";
const good = {
  socket: SOCK,
  wrapper: { pid: 5, start: "100" },
  kwin: { pid: 6, start: "101" },
  group: { pid: 7, start: "102" },
};
const procs: Record<number, Proc> = {
  6: { start: "101", cmd: `kwin_wayland --virtual --socket ${SOCK}` },
  7: { start: "102", cmd: "node vitest.mjs run", pgid: 7 },
};

describe("reapStale", () => {
  const f = `${SOCK}.json`;
  it("kills a verified kwin and test group when the wrapper is gone", () => {
    const w = world({ [f]: good }, procs);
    expect(reapStale("/r", w.d)).toBe(1);
    expect(w.kills).toEqual([
      [6, "SIGKILL"],
      [-7, "SIGKILL"],
    ]);
    expect(w.removed).toContain(f);
  });
  it("leaves a run whose wrapper is alive", () => {
    const w = world({ [f]: good }, { ...procs, 5: { start: "100", cmd: "node" } });
    expect(reapStale("/r", w.d)).toBe(0);
    expect(w.kills).toEqual([]);
  });
  it("does not signal a process whose pid was reused", () => {
    const w = world(
      { [f]: good },
      { 6: { start: "999", cmd: `kwin ${SOCK}` }, 7: { start: "102", cmd: "firefox", pgid: 7 } },
    );
    reapStale("/r", w.d);
    expect(w.kills).toEqual([]);
  });
  it("does not signal a group whose leader is not a group leader", () => {
    const w = world({ [f]: good }, { 7: { start: "102", cmd: "node vitest", pgid: 1 } });
    reapStale("/r", w.d);
    expect(w.kills).toEqual([]);
  });
  it("corrupt state with groupPid 1 signals nothing and is deleted", () => {
    const bad = {
      socket: SOCK,
      wrapper: { pid: 5, start: "100" },
      group: { pid: 1, start: "1" },
      kwin: { pid: 1, start: "1" },
    };
    const w = world(
      {
        [f]: bad,
        [`${SOCK}x.json`]: "{not json",
        "kinetic-test-y.json": { socket: SOCK, wrapper: { pid: 5, start: null } },
      },
      { 1: { start: "1", cmd: `init vitest ${SOCK}`, pgid: 1 } },
    );
    reapStale("/r", w.d);
    expect(w.kills).toEqual([]);
    expect(w.removed).toContain(`${SOCK}x.json`);
    expect(w.removed).toContain("kinetic-test-y.json");
  });
  it("never signals this process or its parent", () => {
    const rec = { ...good, kwin: { pid: 10, start: "1" }, group: { pid: 11, start: "1" } };
    const w = world(
      { [f]: rec },
      { 10: { start: "1", cmd: SOCK }, 11: { start: "1", cmd: "vitest", pgid: 11 } },
    );
    reapStale("/r", w.d);
    expect(w.kills).toEqual([]);
  });
  it("finds the children by their socket when the group was never recorded", () => {
    const { group: _g, ...noGroup } = good;
    const w = world({ [f]: noGroup }, procs, true, [8, 9, 1, 10]);
    expect(reapStale("/r", w.d)).toBe(1);
    expect(w.kills).toEqual([
      [6, "SIGKILL"],
      [8, "SIGKILL"],
      [9, "SIGKILL"],
    ]);
  });
  it("finds the children by their socket when the group leader is dead", () => {
    const w = world({ [f]: good }, { 6: procs[6] as Proc }, true, [8, 9]);
    reapStale("/r", w.d);
    expect(w.kills).toEqual([
      [6, "SIGKILL"],
      [8, "SIGKILL"],
      [9, "SIGKILL"],
    ]);
  });
  it("reaps a run whose record never left its temp file (the wrapper killed before the rename)", () => {
    const tmp = `${SOCK}.json.5.tmp`;
    const w = world({ [tmp]: good }, procs);
    expect(reapStale("/r", w.d)).toBe(1);
    expect(w.kills).toEqual([
      [6, "SIGKILL"],
      [-7, "SIGKILL"],
    ]);
    expect(w.removed).toContain(tmp);
  });
  it("leaves a temp record alone while its writer runs", () => {
    const tmp = `${SOCK}.json.5.tmp`;
    const live = { ...procs, 5: { start: "100", cmd: "node" } };
    for (const v of [good, "{half"]) {
      const w = world({ [tmp]: v }, live);
      expect(reapStale("/r", w.d)).toBe(0);
      expect(w.removed).toEqual([]);
    }
  });
  it("deletes a half-written temp record once its writer is gone, signalling nothing", () => {
    const tmp = `${SOCK}.json.5.tmp`;
    const w = world({ [tmp]: "{half", "kinetic-test-9-x.json.junk.tmp": "{" }, procs);
    expect(reapStale("/r", w.d)).toBe(0);
    expect(w.kills).toEqual([]);
    expect(w.removed).toEqual([tmp]);
  });
  it("drops every record file of a reaped run, a temp one whose pid was reused too", () => {
    const tmp = `${SOCK}.json.5.tmp`;
    // pid 5 is alive again, but it is not the wrapper (another start time)
    const w = world({ [f]: good, [tmp]: "{half" }, { ...procs, 5: { start: "999", cmd: "x" } });
    expect(reapStale("/r", w.d)).toBe(1);
    expect(w.removed).toContain(f);
    expect(w.removed).toContain(tmp);
  });
  it("reaps nothing without /proc", () => {
    const w = world({ [f]: good }, procs, false);
    expect(reapStale("/r", w.d)).toBe(0);
    expect(w.kills).toEqual([]);
  });
  it("validPid rejects 0, 1, negatives, floats, strings, self and parent", () => {
    const d = { self: 10, parent: 11 };
    for (const n of [0, 1, -5, 2.5, "7", null, 10, 11]) expect(validPid(n, d)).toBe(false);
    expect(validPid(12, d)).toBe(true);
  });
});

describe("findOnPath", () => {
  it("only accepts what the executable check accepts", () => {
    const env = { PATH: ["/a", "/b"].join(delimiter) };
    const bx = join("/b", "x");
    expect(findOnPath("x", env, (p: string) => p === bx)).toBe(bx);
    expect(findOnPath("x", env, () => false)).toBeNull();
  });
  it("skips relative PATH entries (a planted ./kwin_wayland is never run)", () => {
    const env = { PATH: [".", "bin", "", "/b"].join(delimiter) };
    expect(findOnPath("x", env, () => true)).toBe(join("/b", "x"));
  });
});

describe("killRecorded", () => {
  const f = `${SOCK}.json`;
  const other = {
    ...good,
    socket: "kinetic-test-55-abc",
    wrapper: { pid: 55, start: "100" },
  };
  it("kills the verified kwin and test group of the given wrapper, even while it lives", () => {
    const w = world(
      { [f]: good, "kinetic-test-55-abc.json": other },
      { ...procs, 5: { start: "100", cmd: "node test-integration.mjs" } },
    );
    expect(killRecorded("/r", 5, w.d)).toBe(1);
    expect(w.kills).toEqual([
      [6, "SIGKILL"],
      [-7, "SIGKILL"],
    ]);
    expect(w.removed).toContain(f);
    expect(w.removed).not.toContain("kinetic-test-55-abc.json");
  });
  it("also reads a record left in its temp file", () => {
    const tmp = `${SOCK}.json.5.tmp`;
    const w = world({ [tmp]: good }, procs);
    expect(killRecorded("/r", 5, w.d)).toBe(1);
    expect(w.removed).toContain(tmp);
  });
  it("still kills the group and drops the files when kwin died after its check", () => {
    // kwin passed same() but exited before its SIGKILL: process.kill throws ESRCH
    const w = world({ [f]: good }, procs);
    const kill = w.d.kill;
    w.d.kill = (pid: number, sig: string) => {
      if (pid === 6) throw Object.assign(new Error("kill ESRCH"), { code: "ESRCH" });
      kill(pid, sig);
    };
    expect(killRecorded("/r", 5, w.d)).toBe(1);
    expect(w.kills).toEqual([[-7, "SIGKILL"]]);
    expect(w.removed).toEqual([f, SOCK, `${SOCK}.lock`]);
  });
  it("keeps going when a child found by its socket is already dead", () => {
    const w = world({ [f]: good }, { 6: procs[6] as Proc }, true, [8, 9]);
    const kill = w.d.kill;
    w.d.kill = (pid: number, sig: string) => {
      if (pid === 8) throw Object.assign(new Error("kill ESRCH"), { code: "ESRCH" });
      kill(pid, sig);
    };
    expect(killRecorded("/r", 5, w.d)).toBe(1);
    expect(w.kills).toEqual([
      [6, "SIGKILL"],
      [9, "SIGKILL"],
    ]);
    expect(w.removed).toContain(f);
  });
  it("does not signal a reused pid, and needs /proc", () => {
    const w = world({ [f]: good }, { 7: { start: "999", cmd: "node vitest", pgid: 7 } });
    killRecorded("/r", 5, w.d);
    expect(w.kills).toEqual([]);
    const n = world({ [f]: good }, procs, false);
    expect(killRecorded("/r", 5, n.d)).toBe(0);
    expect(n.kills).toEqual([]);
  });
});

describe("test profiles", () => {
  it("every integration test makes its profile with newProfileDir (in the run's temp folder)", () => {
    const dir = join(__dirname, "../../apps/desktop/test/integration");
    for (const f of readdirSync(dir).filter((n) => n.endsWith(".ts"))) {
      expect(readFileSync(join(dir, f), "utf8"), f).not.toContain('"kinetic-userdata-"');
    }
  });
});

describe("runKind (the integration run's kind in the heavy-lock queue)", () => {
  it("is a run of named files when any plain argument narrows it, else the full suite", () => {
    expect(wrapper.runKind([])).toBe("suite");
    expect(wrapper.runKind(["--reporter=dot"])).toBe("suite");
    expect(wrapper.runKind(["apps/desktop/test/integration/x.test.ts"])).toBe("files");
  });
  it("does not take an option's value for a file", () => {
    expect(wrapper.runKind(["--reporter", "dot"])).toBe("suite");
    expect(wrapper.runKind(["-t", "drag"])).toBe("suite");
    expect(wrapper.runKind(["--reporter", "dot", "x.test.ts"])).toBe("files");
    expect(wrapper.runKind(["--reporter=dot", "x.test.ts"])).toBe("files");
  });
});

describe("the runner's signals (#170 review)", () => {
  it("has one signal owner: every signal handler goes through it, so a switch of child (kwin failing over to the real display) cannot leave an old handler that exits first", () => {
    const src = readFileSync(join(import.meta.dirname, "..", "test-integration.mjs"), "utf8");
    const handlers = [
      ...src.matchAll(/process\.(?:on|once|addListener|prependListener)\(\s*([^,]+),/g),
    ]
      .map((m) => (m[1] ?? "").trim())
      .filter((what) => what !== '"exit"');
    expect(handlers).toEqual(["s"]);
    expect(src).toMatch(/for \(const s of FORWARDED\) process\.on\(s, \(\) => onSignal\(s\)\);/);
  });
});

describe("a test file's own display left by a run killed outright (review m4)", () => {
  const own = `${SOCK}-42`;
  it("a killed run's sweep removes its files' displays' sockets and locks too", () => {
    const f = `${SOCK}.json`;
    const w = world({ [f]: good, [own]: "", [`${own}.lock`]: "" }, procs);
    expect(reapStale("/r", w.d)).toBe(1);
    expect(w.removed).toEqual(expect.arrayContaining([own, `${own}.lock`]));
  });
  it("one whose run record is gone goes once its file's process (the pid it names) is gone", () => {
    const w = world(
      { [own]: "", [`${own}.lock`]: "", "kinetic-test-6-def-43": "" },
      {
        43: { start: "200", cmd: "node vitest worker" },
      },
    );
    expect(reapStale("/r", w.d)).toBe(0);
    expect(w.removed.sort()).toEqual([own, `${own}.lock`]);
    expect(w.kills).toEqual([]);
  });
  it("leaves another's files, a run's own socket and anything else", () => {
    const w = world(
      { [SOCK]: "", [`${SOCK}.lock`]: "", "other-42": "", "kinetic-test-x-42": "" },
      {},
    );
    reapStale("/r", w.d);
    expect(w.removed).toEqual([]);
  });
});

describe("running a file again after the out-of-memory killer took its test app (#217)", () => {
  const loss = (file: string, reason = "killed") =>
    JSON.stringify({ file, reason, exitCode: 9, availableMb: 382 });

  it("lostFiles: the files that lost a renderer to an outside kill, once each", () => {
    const text = [
      loss("app-drag.test.ts"),
      loss("app-drag.test.ts"),
      "not json",
      loss("app-crash.test.ts", "crashed"), // the renderer's own crash: a bug, never retried
      loss("app-look.test.ts"),
    ].join("\n");
    expect(lostFiles(text)).toEqual(["app-drag.test.ts", "app-look.test.ts"]);
    expect(lostFiles("")).toEqual([]);
  });

  // what the run-notes reporter and a failed teardown write (run-notes.mjs), one JSON line each
  // as a page step fails once its renderer was killed (renderer-loss.ts)
  const OUTSIDE =
    "eval: the page's renderer was ended from outside the test (killed, exit code 15, 382 MB " +
    "of memory available then); the app reloaded the page";
  // each failed file with the errors it holds: by default only the out-of-memory loss
  const run = (
    failed: string[],
    o: { unhandled?: number; reason?: string; errors?: Record<string, string[]> } = {},
  ) =>
    JSON.stringify({
      kind: "run",
      reason: o.reason ?? "failed",
      unhandled: o.unhandled ?? 0,
      failed,
      errors: Object.fromEntries(failed.map((f) => [f, o.errors?.[f] ?? [OUTSIDE, OUTSIDE]])),
    });
  const teardown = (message: string) => JSON.stringify({ kind: "teardown", message });
  // the last teardown's note: every teardown before it ended cleanly (N1)
  const done = JSON.stringify({ kind: "teardown-done" });

  it("runNotes: the run's end and any failed teardown; no run line when vitest never got there", () => {
    const notes = runNotes(
      [run(["app-drag.test.ts"]), "not json", teardown("tests left 1 temp folder"), done].join(
        "\n",
      ),
    );
    expect(notes.run).toEqual({
      reason: "failed",
      unhandled: 0,
      failed: ["app-drag.test.ts"],
      errors: { "app-drag.test.ts": [OUTSIDE, OUTSIDE] },
    });
    expect(notes.teardown).toEqual(["tests left 1 temp folder"]);
    expect(notes.done).toBe(true);
    expect(runNotes("")).toEqual({ run: null, teardown: [], done: false });
  });

  it("oomRetry: only a failed run fully explained by files whose test app the killer took", () => {
    const lost = ["app-drag.test.ts"];
    const notes = (...lines: string[]) => runNotes(lines.join("\n"));
    const drag = run(["app-drag.test.ts"]);
    expect(oomRetry({ code: 1, lost, notes: notes(drag, done) })).toEqual(["app-drag.test.ts"]);
    // N1: no note that every teardown ended (one threw on its own, not through failTeardown):
    // a failure no file shows may be there, so no rerun
    expect(oomRetry({ code: 1, lost, notes: notes(drag) })).toBeNull();
    // vitest ends a run with failed tests by 1: any other code (a crash, a signal) can't tell
    expect(oomRetry({ code: 2, lost, notes: notes(drag, done) })).toBeNull();
    // a failure elsewhere says something about the code: no retry hides it
    expect(
      oomRetry({
        code: 1,
        lost,
        notes: notes(run(["app-drag.test.ts", "app-look.test.ts"]), done),
      }),
    ).toBeNull();
    // C1: an unhandled error, or a teardown that failed (a temp folder a test left, dist changed
    // during the run), is a failure no test file shows: it is never retried away
    expect(
      oomRetry({ code: 1, lost, notes: notes(run(["app-drag.test.ts"], { unhandled: 1 }), done) }),
    ).toBeNull();
    expect(
      oomRetry({ code: 1, lost, notes: notes(drag, teardown("tests left 1 temp folder"), done) }),
    ).toBeNull();
    // a run cut short, or one whose end vitest never reported, can't tell
    expect(
      oomRetry({
        code: 1,
        lost,
        notes: notes(run(["app-drag.test.ts"], { reason: "interrupted" })),
      }),
    ).toBeNull();
    expect(oomRetry({ code: 1, lost, notes: notes() })).toBeNull();
    expect(oomRetry({ code: 0, lost, notes: notes(run([], { reason: "passed" })) })).toBeNull();
    expect(oomRetry({ code: 1, lost: [], notes: notes(drag) })).toBeNull();
    expect(oomRetry({ code: 1, lost, notes: notes(run([])) })).toBeNull();
  });

  it("oomRetry: a lost file reruns only when every error in it is the out-of-memory loss (I1)", () => {
    const lost = ["app-drag.test.ts"];
    const drag = (errors: string[]) =>
      runNotes(
        [run(["app-drag.test.ts"], { errors: { "app-drag.test.ts": errors } }), done].join("\n"),
      );
    expect(oomRetry({ code: 1, lost, notes: drag([OUTSIDE]) })).toEqual(["app-drag.test.ts"]);
    // a real failure earlier in the file (a flaky assertion), then the loss: the failure surfaces
    expect(oomRetry({ code: 1, lost, notes: drag(["expected 3 to be 4", OUTSIDE]) })).toBeNull();
    // a file that failed with nothing to show for it can't tell
    expect(oomRetry({ code: 1, lost, notes: drag([]) })).toBeNull();
    // N3: the loss as a page step fails with it, also inside the driver's error, not an
    // assertion that quotes the words
    const wrapped = `driver error: {"name":"Error","message":"settle${OUTSIDE.slice(4)}"}`;
    expect(oomRetry({ code: 1, lost, notes: drag([wrapped]) })).toEqual(["app-drag.test.ts"]);
    const quoted = `expected '${OUTSIDE}' to match /x/`;
    expect(oomRetry({ code: 1, lost, notes: drag([quoted]) })).toBeNull();
  });

  /**
   * A fake vitest launch: each attempt writes the renderer losses and run notes the real one
   * would (to the files the runner names in `vars`) and resolves its exit code.
   */
  const fakeLaunch = (attempts: Array<{ code: number; lost?: string[]; notes?: string }>) => {
    const calls: string[][] = [];
    const launch = async (args: string[], vars: Record<string, string>) => {
      calls.push(args);
      const a = attempts.shift() ?? { code: 0 };
      const { appendFileSync } = await import("node:fs");
      for (const f of a.lost ?? [])
        appendFileSync(vars.KINETIC_RENDERER_LOSSES as string, `${loss(f)}\n`);
      if (a.notes && vars.KINETIC_RUN_NOTES) appendFileSync(vars.KINETIC_RUN_NOTES, `${a.notes}\n`);
      return a.code;
    };
    return { launch, calls };
  };
  const lostDrag = {
    code: 1,
    lost: ["app-drag.test.ts"],
    notes: `${run(["app-drag.test.ts"])}\n${done}`,
  };

  it("runWithOomRetry: a signal during the wait for memory ends it at once, with no second attempt (I2)", async () => {
    resetSignalsForTest();
    const { launch, calls } = fakeLaunch([lostDrag, { code: 0 }]);
    let readings = 0;
    const result = await runWithOomRetry(launch, ["app-drag"], "flock", {
      platform: "linux",
      // never enough: only the signal can end the wait
      memory: () => {
        readings++;
        return { available: 0, total: 10_000 };
      },
      log: () => {},
      onWait: () => setTimeout(() => handleSignal("SIGINT"), 20),
    });
    resetSignalsForTest();
    removeScratch();
    expect(calls).toHaveLength(1);
    expect(result.code).toBe(130);
    // the need's reading, then the wait's first: the signal ended the pause, not its 2 s step
    expect(readings).toBe(2);
  });

  it("runWithOomRetry: a rerun is noted in the lock's log, and the run's time is not recorded (I3, M1)", async () => {
    resetSignalsForTest();
    const { launch, calls } = fakeLaunch([lostDrag, { code: 0 }]);
    const events: Array<[string, Record<string, unknown>]> = [];
    const result = await runWithOomRetry(launch, ["app-drag"], "flock", {
      platform: "linux",
      memory: () => ({ available: 100_000, total: 100_000 }),
      log: () => {},
      logEvent: (_env: unknown, event: string, fields: Record<string, unknown>) =>
        events.push([event, fields]),
      env: {},
    });
    removeScratch();
    expect(calls).toHaveLength(2);
    expect(result).toEqual({ code: 0, retried: true });
    expect(events).toEqual([
      ["oom-rerun", expect.objectContaining({ files: "app-drag.test.ts", result: "passed" })],
    ]);
    // M1: attempt 1, the wait and attempt 2 under one run's key would skew its estimate
    expect(recordsTime(result)).toBe(false);
    expect(recordsTime({ code: 0 })).toBe(true);
    expect(recordsTime({ code: 1 })).toBe(false);
  });

  it("runWithOomRetry: a stress run never reruns: it counts every failure (I3 ruling)", async () => {
    resetSignalsForTest();
    const { launch, calls } = fakeLaunch([lostDrag, { code: 0 }]);
    const events: string[] = [];
    const result = await runWithOomRetry(launch, ["app-drag"], "held", {
      platform: "linux",
      memory: () => ({ available: 100_000, total: 100_000 }),
      log: () => {},
      logEvent: (_env: unknown, _event: string, fields: { result: string }) =>
        events.push(fields.result),
      env: { KINETIC_OOM_RERUN: "0" },
    });
    removeScratch();
    expect(calls).toHaveLength(1);
    expect(result).toEqual({ code: 1 });
    expect(events).toEqual(["off: a stress run counts every failure"]);
  });

  it("runWithOomRetry: never on Windows, as the memory checks there (M5)", async () => {
    resetSignalsForTest();
    const { launch, calls } = fakeLaunch([lostDrag, { code: 0 }]);
    const result = await runWithOomRetry(launch, ["app-drag"], "unlocked", {
      memory: () => ({ available: 100_000, total: 100_000 }),
      log: () => {},
      logEvent: () => {},
      env: {},
      platform: "win32",
    });
    removeScratch();
    expect(calls).toEqual([["app-drag"]]); // no run-notes reporter either
    expect(result).toEqual({ code: 1 });
  });

  it("the out-of-memory loss's words are the ones a lost page step fails with", () => {
    // a page step fails with `<step>: <message>` (app-driver.ts, pageLost)
    expect(`eval: ${rendererLoss("killed", 15, 180).message}`).toMatch(OUTSIDE_LOSS);
    expect(`eval: ${rendererLoss("killed", 15, null).message}`).toMatch(OUTSIDE_LOSS);
    expect(`eval: ${rendererLoss("crashed", 15, 180).message}`).not.toMatch(OUTSIDE_LOSS);
  });

  it("withReport: adds the run-notes reporter beside the run's own reporters", () => {
    expect(withReport(["app-drag"])).toEqual([
      "app-drag",
      "--reporter=default",
      `--reporter=${RUN_NOTES_REPORTER}`,
    ]);
    expect(withReport(["--reporter", "dot"])).toEqual([
      "--reporter",
      "dot",
      `--reporter=${RUN_NOTES_REPORTER}`,
    ]);
  });

  it("splitArgs: options and file filters as vitest reads them, for every part of the runner (M3)", () => {
    expect(splitArgs(["--silent=false", "app-drag", "-t", "drags", "--maxWorkers=2"])).toEqual({
      options: ["--silent=false", "-t", "drags", "--maxWorkers=2"],
      filters: ["app-drag"],
    });
    // the plain word after a bare flag is its value, as vitest's own parser reads it (to vitest
    // `--silent app-look` is `--silent=app-look`, refused): never a file to run, count or rerun
    const odd = ["--silent", "app-look", "app-drag"];
    expect(splitArgs(odd)).toEqual({ options: ["--silent", "app-look"], filters: ["app-drag"] });
    expect(runKind(odd)).toBe("files");
  });

  it("retryArgs: no report file of any kind of its own (M3)", () => {
    expect(
      retryArgs(
        ["--outputFile=r.xml", "--outputFile.junit", "j.xml", "--outputFile.html=o", "-t", "x"],
        ["app-drag.test.ts"],
      ),
    ).toEqual([join("apps", "desktop", "test", "integration", "app-drag.test.ts"), "-t", "x"]);
  });

  it("retryArgs: the run's options with only the files to run again, and no report file of its own", () => {
    expect(
      retryArgs(
        ["--silent=false", "app-drag", "-t", "drags", "app-look", "--outputFile.json=timing.json"],
        ["app-drag.test.ts"],
      ),
    ).toEqual([
      join("apps", "desktop", "test", "integration", "app-drag.test.ts"),
      "--silent=false",
      "-t",
      "drags",
    ]);
  });

  it("retryArgs: the files first, so the alone pass's last bare flag never takes one as its value", () => {
    const args = retryArgs(["--no-file-parallelism"], ["f.alone.test.ts"]);
    expect(splitArgs(args).filters).toEqual([
      join("apps", "desktop", "test", "integration", "f.alone.test.ts"),
    ]);
  });
});
