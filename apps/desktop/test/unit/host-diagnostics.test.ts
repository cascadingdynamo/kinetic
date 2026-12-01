import { describe, expect, it } from "vitest";
import type { CrashInput, LogEvent } from "../../src/diagnostics/index.js";
import { asWorker, HostDiagnosticsRelay } from "../../src/main/host-diagnostics.js";

function fake() {
  const reports: CrashInput[] = [];
  const ingested: LogEvent[] = [];
  const logs: { level: string; msg: string; data?: Record<string, unknown> }[] = [];
  return {
    reports,
    ingested,
    logs,
    diag: {
      log: (level: string, msg: string, data?: Record<string, unknown>) =>
        void logs.push({ level, msg, ...(data ? { data } : {}) }),
      ingest: (e: LogEvent) => void ingested.push(e),
      reportCrash: async (c: CrashInput) => {
        reports.push(c);
        return "dir";
      },
    },
  };
}
const running = () => true;
const crash = (
  message: string,
  jobId = 7,
  stack = `Error: ${message}\n    at draw (blob:x:1:1)`,
) => ({
  type: "crash",
  jobId,
  payload: { kind: "rejection", proc: "worker", message, stack },
});

describe("asWorker", () => {
  it("a worker event claiming to be the UI page is recorded as the worker", () => {
    const f = fake();
    const relay = new HostDiagnosticsRelay(f.diag, undefined, undefined, ["ui", "worker"]);
    const forged = {
      type: "crash",
      payload: { kind: "exception", proc: "ui", message: "forged" },
    };
    relay.accept(asWorker(forged), () => false);
    relay.accept(
      asWorker({ type: "log", payload: { level: "warn", proc: "ui", msg: "x" } }),
      () => false,
    );
    expect(f.reports).toEqual([expect.objectContaining({ proc: "worker", message: "forged" })]);
    expect(f.ingested).toEqual([expect.objectContaining({ proc: "worker", msg: "x" })]);
    expect(forged.payload.proc).toBe("ui"); // the input is not changed
  });

  it("leaves anything that isn't an event as it is (the relay drops it)", () => {
    expect(asWorker(null)).toBeNull();
    expect(asWorker({ type: "crash" })).toEqual({ type: "crash" });
  });
});

describe("HostDiagnosticsRelay", () => {
  it("reports a repeated crash event once and summarizes the count at job end", () => {
    const f = fake();
    const relay = new HostDiagnosticsRelay(f.diag);
    for (let i = 0; i < 30; i++) relay.accept(crash("boom"), running);
    expect(f.reports).toHaveLength(1);
    expect(f.reports[0]).toMatchObject({ kind: "rejection", proc: "worker", message: "boom" });
    relay.endJob(7);
    expect(f.logs).toEqual([
      {
        level: "warn",
        msg: "render host crash event repeated",
        data: { jobId: 7, kind: "rejection", occurrences: 30 },
      },
    ]);
  });

  it("caps distinct crash reports per job", () => {
    const f = fake();
    const relay = new HostDiagnosticsRelay(f.diag, { maxReportsPerJob: 5, maxLogsPerJob: 10 });
    for (let i = 0; i < 20; i++) relay.accept(crash(`boom ${i}`), running);
    expect(f.reports).toHaveLength(5);
    relay.endJob(7);
    expect(f.logs.map((l) => l.msg)).toEqual(["render host crash reports capped"]);
    expect(f.logs[0]?.data).toMatchObject({ unreported: 15 });
  });

  it("buckets per job: the same crash in another job is reported again", () => {
    const f = fake();
    const relay = new HostDiagnosticsRelay(f.diag);
    relay.accept(crash("boom", 1), running);
    relay.accept(crash("boom", 2), running);
    expect(f.reports).toHaveLength(2);
  });

  it("ignores malformed events", () => {
    const f = fake();
    const relay = new HostDiagnosticsRelay(f.diag);
    const bad: unknown[] = [
      null,
      "x",
      { type: "crash" },
      { type: "crash", payload: { kind: "rejection", proc: "worker", message: 5 } },
      { type: "crash", payload: { kind: "native", proc: "worker", message: "m" } },
      { type: "crash", payload: { kind: "rejection", proc: "main", message: "m" } },
      { type: "crash", payload: { kind: "rejection", proc: "worker", message: "m", stack: {} } },
      { type: "log", payload: { level: "loud", proc: "host", msg: "m" } },
      { type: "log", payload: { level: "info", proc: "host", msg: { toString: 1 } } },
      { type: "other", payload: { level: "info", proc: "host", msg: "m" } },
    ];
    for (const b of bad) relay.accept(b, running);
    expect(f.reports).toEqual([]);
    expect(f.ingested).toEqual([]);
  });

  it("truncates long messages and caps log events per job", () => {
    const f = fake();
    const relay = new HostDiagnosticsRelay(f.diag, { maxReportsPerJob: 5, maxLogsPerJob: 3 });
    relay.accept(crash("x".repeat(10000)), running);
    expect(f.reports[0]?.message.length).toBeLessThanOrEqual(2001);
    for (let i = 0; i < 10; i++) {
      relay.accept(
        { type: "log", jobId: 7, payload: { level: "info", proc: "worker", msg: `m${i}`, t: "t" } },
        running,
      );
    }
    expect(f.ingested.map((e) => e.msg)).toEqual(["m0", "m1", "m2"]);
    relay.endJob(7);
    expect(f.logs.at(-1)).toEqual({
      level: "warn",
      msg: "render host log events dropped",
      data: { jobId: 7, dropped: 7 },
    });
  });

  it("puts events of unknown or finished jobs in a shared bucket", () => {
    const f = fake();
    const relay = new HostDiagnosticsRelay(f.diag);
    relay.accept(crash("late", 3), () => false);
    relay.accept(crash("late", 4), () => false);
    expect(f.reports).toHaveLength(1);
    expect(f.reports[0]?.details).toBeUndefined();
  });
});

describe("HostDiagnosticsRelay: untagged events and bounded memory", () => {
  const warn = (i: number) => ({
    type: "log",
    payload: { level: "warn", proc: "host", msg: `w${i}`, t: "t" },
  });

  it("caps untagged log events per rolling minute, not per lifetime", () => {
    const f = fake();
    let t = 0;
    const relay = new HostDiagnosticsRelay(f.diag, undefined, () => t);
    for (let i = 0; i < 250; i++) {
      relay.accept(warn(i), running);
      t += 500; // 250 events over ~2 minutes: at most 120 per minute
    }
    expect(f.ingested).toHaveLength(250);
  });

  it("drops untagged events beyond the cap within one minute and says how many", () => {
    const f = fake();
    let t = 0;
    const relay = new HostDiagnosticsRelay(f.diag, undefined, () => t);
    for (let i = 0; i < 250; i++) relay.accept(warn(i), running);
    expect(f.ingested).toHaveLength(200);
    t += 61000;
    relay.accept(warn(999), running); // a new minute: summarize the old one, accept again
    expect(f.ingested.at(-1)?.msg).toBe("w999");
    expect(f.logs).toContainEqual({
      level: "warn",
      msg: "render host log events dropped",
      data: { jobId: 0, dropped: 50 },
    });
  });

  it("untagged crash reports are capped per rolling minute too", () => {
    const f = fake();
    let t = 0;
    const relay = new HostDiagnosticsRelay(f.diag, undefined, () => t);
    for (let i = 0; i < 10; i++) relay.accept(crash(`e${i}`, 0), () => false);
    expect(f.reports).toHaveLength(5);
    t += 61000;
    relay.accept(crash("later", 0), () => false);
    expect(f.reports).toHaveLength(6);
  });

  it("stops remembering new distinct errors once the report cap is reached", () => {
    const f = fake();
    const relay = new HostDiagnosticsRelay(f.diag);
    for (let i = 0; i < 10000; i++) relay.accept(crash(`varying message ${i}`), running);
    expect(f.reports).toHaveLength(5);
    expect(relay.rememberedErrors(7)).toBe(5);
    relay.endJob(7);
    expect(f.logs).toContainEqual({
      level: "warn",
      msg: "render host crash reports capped",
      data: { jobId: 7, unreported: 9995 },
    });
  });
  describe("for the UI page", () => {
    const ui = (f: ReturnType<typeof fake>) =>
      new HostDiagnosticsRelay(f.diag, undefined, undefined, ["ui", "worker"]);
    const event = (proc: string) => ({
      type: "crash",
      payload: { kind: "exception", proc, message: `from ${proc}` },
    });

    it("accepts proc ui and worker, and nothing else", () => {
      const f = fake();
      const relay = ui(f);
      relay.accept(event("ui"), () => false);
      relay.accept(event("worker"), () => false);
      relay.accept(event("app"), () => false); // would trigger the dialog: never from a page
      relay.accept(event("cli"), () => false);
      expect(f.reports.map((r) => r.proc)).toEqual(["ui", "worker"]);
    });

    it("an identical error from worker does not swallow the ui one", () => {
      const f = fake();
      const relay = ui(f);
      const same = (proc: string) => ({
        type: "crash",
        payload: { kind: "exception", proc, message: "same", stack: "Error\n    at f (x:1:1)" },
      });
      relay.accept(same("worker"), () => false);
      relay.accept(same("ui"), () => false);
      expect(f.reports.map((r) => r.proc)).toEqual(["worker", "ui"]);
    });

    it("the host relay still refuses proc ui", () => {
      const f = fake();
      new HostDiagnosticsRelay(f.diag).accept(event("ui"), () => false);
      expect(f.reports).toEqual([]);
    });
  });
});
