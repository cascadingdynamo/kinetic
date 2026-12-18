import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type CrashReport, writeReportSync } from "../../../src/diagnostics/crash-report.js";
import {
  type Diagnostics,
  diagnosticsDir,
  initDiagnostics,
  type LogEvent,
  redactPaths,
  resolveAppVersion,
} from "../../../src/diagnostics/index.js";
import { KEPT_REPORTS, MAX_REPORT_BYTES } from "../../../src/diagnostics/prune.js";
import { SINK_TIMEOUT_MS } from "../../../src/diagnostics/sinks.js";
import { HostDiagnosticsRelay } from "../../../src/main/host-diagnostics.js";

let dir: string;
const saved = process.env.KINETIC_DIAGNOSTICS_DIR;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "diag-"));
  process.env.KINETIC_DIAGNOSTICS_DIR = dir;
});
afterEach(() => {
  if (saved === undefined) {
    delete process.env.KINETIC_DIAGNOSTICS_DIR;
  } else process.env.KINETIC_DIAGNOSTICS_DIR = saved;
  rmSync(dir, { recursive: true, force: true });
});

function init(
  extra: {
    keepSessions?: number;
    gpuProvider?: () => unknown;
    newId?: () => string;
    envProvider?: () => import("../../../src/diagnostics/index.js").CrashReport["env"];
  } = {},
): Diagnostics {
  return initDiagnostics({ proc: "cli", appVersion: "1.2.3", capture: false, ...extra });
}
const sessionFiles = () => readdirSync(join(dir, "logs")).sort();

describe("paths", () => {
  it("honours the env override", () => {
    expect(diagnosticsDir()).toBe(dir);
  });
  it("resolveAppVersion returns a version string", () => {
    expect(resolveAppVersion()).toMatch(/^\d+\.\d+\.\d+/);
  });
});

describe("logging", () => {
  it("creates logs/ and crashes/ and writes JSON lines", async () => {
    const d = init();
    expect(sessionFiles()).toHaveLength(1);
    expect(readdirSync(join(dir, "crashes"))).toEqual([]);
    d.log("info", "hi", { a: 1 });
    await d.flush();
    const lines = readFileSync(join(dir, "logs", sessionFiles()[0] as string), "utf8")
      .trim()
      .split("\n");
    expect(lines).toHaveLength(1);
    const e = JSON.parse(lines[0] as string) as LogEvent;
    expect(e).toMatchObject({ level: "info", proc: "cli", msg: "hi", data: { a: 1 } });
    expect(new Date(e.t).toISOString()).toBe(e.t);
  });

  it("keeps the proc of ingested events", async () => {
    const d = init();
    d.ingest({ t: new Date().toISOString(), level: "warn", proc: "worker", msg: "w" });
    await d.flush();
    const text = readFileSync(join(dir, "logs", sessionFiles()[0] as string), "utf8");
    expect(JSON.parse(text.trim()).proc).toBe("worker");
  });

  it("prunes old sessions, keeping the newest N plus the new one", () => {
    mkdirSync(join(dir, "logs"), { recursive: true });
    for (let i = 0; i < 25; i++) {
      const n = String(i).padStart(2, "0");
      writeFileSync(join(dir, "logs", `2020-01-01T00-00-${n}.000Z-1.jsonl`), "");
    }
    init({ keepSessions: 20 });
    const files = sessionFiles();
    expect(files).toHaveLength(21);
    expect(files[0]).toBe("2020-01-01T00-00-05.000Z-1.jsonl");
  });
});

describe("crash reports", () => {
  it("writes a report with env, log tail and the last 50 operations", async () => {
    const d = init();
    d.log("info", "before");
    for (let i = 0; i < 60; i++) d.recordOperation({ op: "move", i });
    const crashDir = await d.reportCrash({
      kind: "exception",
      proc: "cli",
      message: "boom",
      stack: "Error: boom\n at x",
    });
    const id = basename(crashDir);
    expect(crashDir).toBe(join(dir, "crashes", id));
    expect(id).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}\.\d{3}Z-[0-9a-f]{6}$/);
    const report = JSON.parse(readFileSync(join(dir, "crashes", id, "report.json"), "utf8"));
    expect(report).toMatchObject({ formatVersion: 1, id, message: "boom", appVersion: "1.2.3" });
    expect(typeof report.env.os).toBe("string");
    expect(report.logTail.map((e: LogEvent) => e.msg)).toContain("before");
    expect(report.recentOperations).toHaveLength(50);
    expect(report.recentOperations[0].i).toBe(10);
    expect(Object.keys(report).slice(0, 6)).toEqual([
      "formatVersion",
      "id",
      "time",
      "appVersion",
      "kind",
      "proc",
    ]);
  });

  it("a worker flooding log lines and crashes outside any job writes small reports (#78)", async () => {
    const d = init();
    let now = 0;
    const relay = new HostDiagnosticsRelay(d, undefined, () => now);
    const big = "\u0001".repeat(21000);
    for (let minute = 0; minute < 3; minute++) {
      now = minute * 61000;
      for (let i = 0; i < 200; i++)
        relay.accept(
          { type: "log", payload: { proc: "worker", level: "info", msg: "x", data: { s: big } } },
          () => false,
        );
      for (let i = 0; i < 5; i++)
        relay.accept(
          {
            type: "crash",
            payload: { proc: "worker", kind: "exception", message: `m${minute}-${i}` },
          },
          () => false,
        );
    }
    await new Promise((r) => setTimeout(r, 50));
    const reports = readdirSync(join(dir, "crashes"));
    expect(reports).toHaveLength(15);
    for (const id of reports) {
      const text = readFileSync(join(dir, "crashes", id, "report.json"));
      expect(text.length).toBeLessThanOrEqual(MAX_REPORT_BYTES);
      // the newest lines are kept, as many as fit
      expect(JSON.parse(text.toString()).logTail.length).toBeGreaterThan(0);
    }
  });

  it("a crash with a huge message still writes a report within the size", async () => {
    const d = init();
    const id = basename(
      await d.reportCrash({
        kind: "exception",
        proc: "cli",
        message: "m".repeat(5e6),
        stack: "s".repeat(5e6),
      }),
    );
    const text = readFileSync(join(dir, "crashes", id, "report.json"));
    expect(text.length).toBeLessThanOrEqual(MAX_REPORT_BYTES);
    expect(JSON.parse(text.toString()).message).toMatch(/^m+…$/);
  });

  it("the crashes folder keeps at most KEPT_REPORTS reports while a run writes them", async () => {
    const d = init();
    for (let i = 0; i < KEPT_REPORTS + 5; i++)
      await d.reportCrash({ kind: "exception", proc: "cli", message: `m${i}` });
    expect(readdirSync(join(dir, "crashes"))).toHaveLength(KEPT_REPORTS);
    const newest = (await d.listReports())[0];
    expect(newest?.message).toBe(`m${KEPT_REPORTS + 4}`);
  });

  it("limits logTail to 200 events", async () => {
    const d = init();
    for (let i = 0; i < 250; i++) d.log("debug", `m${i}`);
    const id = basename(await d.reportCrash({ kind: "exception", proc: "cli", message: "x" }));
    const r = await d.readReport(id);
    expect(r.logTail).toHaveLength(200);
    expect(r.logTail.at(-1)?.msg).toBe("crash: x"); // the crash itself is logged first
    expect(r.logTail.at(-2)?.msg).toBe("m249");
  });

  it("lists newest first and round-trips; unknown id rejects", async () => {
    const d = init();
    const a = basename(await d.reportCrash({ kind: "exception", proc: "cli", message: "a" }));
    await new Promise((r) => setTimeout(r, 5));
    const b = basename(await d.reportCrash({ kind: "worker-error", proc: "worker", message: "b" }));
    const list = await d.listReports();
    expect(list.map((s) => s.id)).toEqual([b, a]);
    expect(list[0]).toMatchObject({ kind: "worker-error", message: "b" });
    expect((await d.readReport(a)).message).toBe("a");
    await expect(d.readReport("nope")).rejects.toThrow(/not found/);
    await expect(d.readReport("../logs")).rejects.toThrow(/not found/);
  });

  it("a report.json nested far too deep reads as not found, never overflowing (#263)", async () => {
    const d = init();
    const id = basename(await d.reportCrash({ kind: "exception", proc: "cli", message: "a" }));
    const n = 100_000;
    const file = join(dir, "crashes", id, "report.json");
    writeFileSync(file, `{"id":"x","extra":${"[".repeat(n)}${"]".repeat(n)}}`);
    await expect(d.readReport(id)).rejects.toThrow(/not found/);
  });

  it("a throwing sink never breaks reporting; a good sink gets the report", async () => {
    const d = init();
    let got: unknown;
    d.addSink({
      name: "bad",
      onCrash: async () => {
        throw new Error("nope");
      },
    });
    d.addSink({
      name: "good",
      onCrash: async (r) => {
        got = r;
      },
    });
    const id = basename(await d.reportCrash({ kind: "exception", proc: "cli", message: "m" }));
    await d.flush();
    expect(await d.readReport(id)).toEqual(got);
    const log = readFileSync(join(dir, "logs", sessionFiles()[0] as string), "utf8");
    expect(log).toMatch(/"level":"warn".*bad/);
  });
});

describe("hostile data and failing providers", () => {
  it("circular and BigInt data in log() never throw and do not poison reports", async () => {
    const d = init();
    const circ: Record<string, unknown> = { a: 1 };
    circ.self = circ;
    expect(() => d.log("info", "c", circ)).not.toThrow();
    expect(() => d.log("info", "b", { n: 10n, f: () => 1, s: Symbol("x") })).not.toThrow();
    d.recordOperation({ op: "weird", circ });
    const crashDir = await d.reportCrash({
      kind: "exception",
      proc: "cli",
      message: "m",
      details: circ,
    });
    const r = JSON.parse(readFileSync(join(crashDir, "report.json"), "utf8"));
    expect(r.details.self).toBe("[Circular]");
    expect(r.logTail.find((e: LogEvent) => e.msg === "b").data.n).toBe("10");
    expect(r.recentOperations[0].circ.self).toBe("[Circular]");
  });

  it("circular details alone still produce a parseable report", async () => {
    const d = init();
    const details: Record<string, unknown> = {};
    details.me = details;
    const crashDir = await d.reportCrash({
      kind: "worker-error",
      proc: "worker",
      message: "x",
      details,
    });
    expect(JSON.parse(readFileSync(join(crashDir, "report.json"), "utf8")).formatVersion).toBe(1);
  });

  it("a throwing GPU provider degrades to a note", async () => {
    const d = init({
      gpuProvider: () => {
        throw new Error("not ready");
      },
    });
    const dir2 = await d.reportCrash({ kind: "exception", proc: "cli", message: "g" });
    const r = JSON.parse(readFileSync(join(dir2, "report.json"), "utf8"));
    expect(r.env.gpu).toBe("unavailable: not ready");
  });

  it("a throwing env provider still writes the core fields", async () => {
    const d = init({
      envProvider: () => {
        throw new Error("env broke");
      },
    });
    const dir2 = await d.reportCrash({ kind: "exception", proc: "cli", message: "e", stack: "s" });
    const r = JSON.parse(readFileSync(join(dir2, "report.json"), "utf8"));
    expect(r).toMatchObject({
      formatVersion: 1,
      appVersion: "1.2.3",
      kind: "exception",
      proc: "cli",
      message: "e",
      stack: "s",
    });
    expect(r.env.os).toBe("unavailable");
  });

  it("writeReportSync refuses to overwrite an existing report folder", () => {
    const crashes = join(dir, "crashes");
    mkdirSync(join(crashes, "same-id"), { recursive: true });
    expect(() => writeReportSync(crashes, { id: "same-id" } as CrashReport)).toThrow(/EEXIST/);
  });

  it("serializes toJSON objects, Map and Set sensibly", async () => {
    const d = init();
    const dir2 = await d.reportCrash({
      kind: "exception",
      proc: "cli",
      message: "t",
      details: {
        url: new URL("http://x.test/a"),
        m: new Map([["k", 1]]),
        s: new Set([1, 2]),
        b: Buffer.from("hi"),
      },
    });
    const r = JSON.parse(readFileSync(join(dir2, "report.json"), "utf8"));
    expect(r.details.url).toBe("http://x.test/a");
    expect(r.details.m).toEqual({ k: 1 });
    expect(r.details.s).toEqual([1, 2]);
    expect(r.details.b).toBe("[Uint8Array: 2 bytes]"); // binary: its size, never its bytes
  });

  it("an id collision regenerates the id and never overwrites", async () => {
    const ids = ["same", "same", "other"];
    const d = init({ newId: () => ids.shift() as string });
    const first = await d.reportCrash({ kind: "exception", proc: "cli", message: "one" });
    const second = await d.reportCrash({ kind: "exception", proc: "cli", message: "two" });
    expect(basename(first)).toBe("same");
    expect(basename(second)).toBe("other");
    expect((await d.readReport("same")).message).toBe("one");
  });

  it("a hanging sink times out, is named in a warn, and reporting still returns", async () => {
    const d = init();
    d.addSink({ name: "stuck", onCrash: () => new Promise(() => {}) });
    // it returns (a hang would run into the test's own timeout); the warn below says why
    await d.reportCrash({ kind: "exception", proc: "cli", message: "h" });
    await d.flush();
    const log = readFileSync(join(dir, "logs", sessionFiles()[0] as string), "utf8");
    expect(log).toMatch(/"level":"warn".*stuck.*timed out/);
  }, 10000);
});

describe("redactPaths", () => {
  it("redacts HOME before any non-name character, but not a longer sibling name", () => {
    const home = process.env.HOME;
    process.env.HOME = "/home/user";
    try {
      expect(redactPaths('cwd "/home/user" x')).toBe('cwd "~" x');
      expect(redactPaths("/home/user:/usr/bin")).toBe("~:/usr/bin");
      expect(redactPaths("in /home/user, then")).toBe("in ~, then");
      expect(redactPaths("at f (/home/user/a.ts:1:2)\n    at g (/home/user\n    at h")).toBe(
        "at f (~/a.ts:1:2)\n    at g (~\n    at h",
      );
      expect(redactPaths("/home/user2/x /home/user-old")).toBe("/home/user2/x /home/user-old");
    } finally {
      process.env.HOME = home;
    }
  });
  it("does not touch a longer sibling name, and handles a trailing slash on HOME", () => {
    const home = process.env.HOME;
    try {
      process.env.HOME = "/home/user";
      expect(redactPaths("/home/user2/x /home/user")).toBe("/home/user2/x ~");
      process.env.HOME = "/home/user/";
      expect(redactPaths("/home/user/x")).toBe("~/x");
    } finally {
      process.env.HOME = home;
    }
  });

  it("replaces the home dir with ~", () => {
    const home = process.env.HOME;
    process.env.HOME = "/home/user";
    try {
      expect(redactPaths("/home/user/x and /home/user/y")).toBe("~/x and ~/y");
    } finally {
      process.env.HOME = home;
    }
  });
});

describe("process capture", () => {
  /** The bound on one child: a child that never exits must fail the test, not block the worker
      (a synchronous spawn cannot be interrupted by the test's own timeout). */
  const CHILD_MS = 15_000;
  function crashChild(body: string, env: Record<string, string> = {}, timeoutMs = CHILD_MS) {
    const script = join(dir, "child.ts");
    const mod = resolve(import.meta.dirname, "../../../src/diagnostics/index.ts");
    writeFileSync(
      script,
      `import { initDiagnostics } from ${JSON.stringify(mod)};\nconst d = initDiagnostics({ proc: "cli", appVersion: "t" });\n${body}\n`,
    );
    // Plain node with tsx's loader: not `npx tsx`, whose CLI listens on a socket in TMPDIR (a long
    // TMPDIR makes that fail with EINVAL) and costs npm's startup (about 3 s, more under load).
    const r = spawnSync(process.execPath, ["--import", "tsx", script], {
      env: { ...process.env, KINETIC_DIAGNOSTICS_DIR: dir, ...env },
      cwd: resolve(import.meta.dirname, "../../../../.."),
      encoding: "utf8",
      timeout: timeoutMs,
    });
    // A child that died before it could crash on purpose says why, not "no crashes folder".
    if (r.error || !existsSync(join(dir, "crashes"))) {
      throw new Error(
        `the child exited ${r.status ?? r.signal} without a crash report: ${r.error?.message ?? ""}\n${r.stderr}`,
      );
    }
    const reports = readdirSync(join(dir, "crashes")).map((id) =>
      JSON.parse(readFileSync(join(dir, "crashes", id, "report.json"), "utf8")),
    );
    const logs = existsSync(join(dir, "logs"))
      ? readdirSync(join(dir, "logs"))
          .map((f) => readFileSync(join(dir, "logs", f), "utf8"))
          .join("")
      : "";
    return { status: r.status, reports, logs };
  }

  it("a child that never exits is stopped at the bound and fails by name", () => {
    expect(() => crashChild("setInterval(() => {}, 1000);", {}, 1500)).toThrow(
      /the child exited SIGTERM without a crash report: .*ETIMEDOUT/,
    );
  });

  it("uncaught exception exits 70 and leaves a report", () => {
    const { status, reports } = crashChild(`setTimeout(() => { throw new Error("kaboom"); }, 0);`);
    expect(status).toBe(70);
    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({ kind: "exception", message: "kaboom" });
  }, 30000);

  it("a never-resolving sink does not stop the process exiting 70", () => {
    const { status, reports, logs } = crashChild(
      `d.addSink({ name: "stuck", onCrash: () => new Promise(() => {}) });
setTimeout(() => { throw new Error("with-sink"); }, 0);`,
    );
    expect(status).toBe(70);
    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({ message: "with-sink" });
    // It exited because the sink's own bound ran out (logged), not through the 5 s watchdog
    // (which exits without a word). A wall-clock limit here timed the launcher, not this.
    expect(logs).toContain('diagnostics sink \\"stuck\\" failed');
    expect(logs).toContain(`timed out after ${SINK_TIMEOUT_MS} ms`);
  }, 20000);

  it("runs the child whatever the temp folder's path length (a socket path is capped at 108 bytes)", () => {
    const longTmp = join(dir, "t".repeat(120));
    mkdirSync(longTmp);
    const { status, reports } = crashChild(
      `setTimeout(() => { throw new Error("long-tmp"); }, 0);`,
      {
        TMPDIR: longTmp,
      },
    );
    expect(status).toBe(70);
    expect(reports[0]).toMatchObject({ message: "long-tmp" });
  }, 30000);

  it("unhandled rejection exits 70 and leaves a report", () => {
    const { status, reports } = crashChild(`Promise.reject(new Error("rejected"));`);
    expect(status).toBe(70);
    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({ kind: "rejection", message: "rejected" });
  }, 30000);
});

describe("the session log is bounded (#78)", () => {
  it("cuts a long line and stops the file at its limit, with one line saying so", async () => {
    const { MAX_LINE, MAX_LOG_FILE, SessionLogger } = await import(
      "../../../src/diagnostics/logger.js"
    );
    const logger = new SessionLogger(join(dir, "s.jsonl"), "app");
    const big = "x".repeat(MAX_LINE);
    const n = Math.ceil(MAX_LOG_FILE / (MAX_LINE / 4)) + 10;
    for (let i = 0; i < n; i++) logger.log("info", "m", { a: big.slice(0, MAX_LINE / 4 - 100) });
    logger.log("info", "huge", { a: big, b: big });
    await logger.flush();
    const text = readFileSync(join(dir, "s.jsonl"), "utf8");
    expect(text.length).toBeLessThan(MAX_LOG_FILE + MAX_LINE * 2);
    expect(text.trimEnd().split("\n").at(-1)).toContain("Log file full");
    expect(logger.logTail().at(-1)).toMatchObject({ msg: "huge", data: { a: "[Too large]" } });
  });

  it("an Error's message counts against the budget; a long one is cut", async () => {
    const { sanitize, SANITIZE_BUDGET } = await import("../../../src/diagnostics/sanitize.js");
    // 2 MB over IPC: one Error shared 30000 times, each standing for 1 MiB once written
    const list = Array(30000).fill(new Error("x".repeat(2 ** 20)));
    const text = JSON.stringify(sanitize({ list }));
    expect(text.length).toBeLessThan(SANITIZE_BUDGET + 1024);
    expect(text).toContain('"message":"xxx');
  });
});
