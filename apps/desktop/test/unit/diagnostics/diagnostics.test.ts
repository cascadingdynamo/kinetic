import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  type Diagnostics,
  diagnosticsDir,
  initDiagnostics,
  type LogEvent,
  redactPaths,
  resolveAppVersion,
} from "../../../src/diagnostics/index.js";

let dir: string;
const saved = process.env.VIDEO_APP_DIAGNOSTICS_DIR;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "diag-"));
  process.env.VIDEO_APP_DIAGNOSTICS_DIR = dir;
});
afterEach(() => {
  if (saved === undefined) {
    delete process.env.VIDEO_APP_DIAGNOSTICS_DIR;
  } else process.env.VIDEO_APP_DIAGNOSTICS_DIR = saved;
  rmSync(dir, { recursive: true, force: true });
});

function init(extra: { keepSessions?: number } = {}): Diagnostics {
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

describe("redactPaths", () => {
  it("replaces the home dir with ~", () => {
    const home = process.env.HOME;
    process.env.HOME = "/home/deck";
    try {
      expect(redactPaths("/home/deck/x and /home/deck/y")).toBe("~/x and ~/y");
    } finally {
      process.env.HOME = home;
    }
  });
});

describe("process capture", () => {
  function crashChild(body: string) {
    const script = join(dir, "child.ts");
    const mod = resolve(import.meta.dirname, "../../../src/diagnostics/index.ts");
    writeFileSync(
      script,
      `import { initDiagnostics } from ${JSON.stringify(mod)};\ninitDiagnostics({ proc: "cli", appVersion: "t" });\n${body}\n`,
    );
    const r = spawnSync("npx", ["tsx", script], {
      env: { ...process.env, VIDEO_APP_DIAGNOSTICS_DIR: dir },
      cwd: resolve(import.meta.dirname, "../../../../.."),
      encoding: "utf8",
    });
    const reports = readdirSync(join(dir, "crashes")).map((id) =>
      JSON.parse(readFileSync(join(dir, "crashes", id, "report.json"), "utf8")),
    );
    return { status: r.status, reports };
  }

  it("uncaught exception exits 70 and leaves a report", () => {
    const { status, reports } = crashChild(`setTimeout(() => { throw new Error("kaboom"); }, 0);`);
    expect(status).toBe(70);
    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({ kind: "exception", message: "kaboom" });
  }, 30000);

  it("unhandled rejection exits 70 and leaves a report", () => {
    const { status, reports } = crashChild(`Promise.reject(new Error("rejected"));`);
    expect(status).toBe(70);
    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({ kind: "rejection", message: "rejected" });
  }, 30000);
});
