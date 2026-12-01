import { homedir } from "node:os";
import { describe, expect, it } from "vitest";
import type { CrashReport } from "../../src/diagnostics/index.js";
import {
  checkCopyOptions,
  formatReportForCopy,
  formatReportText,
  graphicsSummary,
  redactReport,
} from "../../src/diagnostics/index.js";

const home = homedir();
const report: CrashReport = {
  formatVersion: 1,
  id: "2026-12-01T10-00-00.000Z-abc123",
  time: "2026-12-01T10:00:00.000Z",
  appVersion: "0.2.0",
  kind: "exception",
  proc: "ui",
  message: `Cannot read ${home}/x`,
  stack: `Error: bad\n    at f (${home}/app/ui.js:1:1)`,
  env: { os: "Linux 6", arch: "x64", node: "22.0.0", electron: "40.0.0" },
  recentOperations: [{ op: "setProp", id: "c1" }],
  logTail: [{ t: "2026-12-01T10:00:00.000Z", level: "warn", proc: "ui", msg: "hello" }],
};

describe("report text", () => {
  it("lists every section in plain words", () => {
    const text = formatReportText(report);
    for (const h of ["What happened", "Stack", "This computer", "Recent edits", "Recent log"]) {
      expect(text).toContain(h);
    }
    expect(text).toContain("Electron: 40.0.0");
  });

  it("hides the home folder in the text and in the viewer's copy", () => {
    expect(formatReportText(report)).not.toContain(home);
    expect(formatReportText(report)).toContain("~/app/ui.js");
    const r = redactReport(report);
    expect(JSON.stringify(r)).not.toContain(home);
    expect(r.message).toBe("Cannot read ~/x");
    expect(r.id).toBe(report.id);
  });
});

describe("report text: the Output section", () => {
  const withOutput: CrashReport = {
    ...report,
    outputTail: [
      {
        id: 1,
        time: Date.UTC(2026, 11, 1, 9, 59),
        level: "error",
        source: "c1",
        text: "Box threw",
      },
      {
        id: 2,
        time: Date.UTC(2026, 11, 1, 10, 0),
        level: "info",
        source: "Project",
        text: `Opened ${home}/demo`,
        detail: "l1\nl2",
      },
    ],
  };

  it("prints 'Output (this run)' by default, with details indented", () => {
    const text = formatReportText(withOutput);
    expect(text).toContain("Output (this run)");
    expect(text).toContain("error c1 Box threw");
    expect(text).toContain("    l2");
    expect(text).not.toContain(home);
  });

  it("leaves the section out without includeOutput, and for older reports", () => {
    expect(formatReportText(withOutput, { includeOutput: false })).not.toContain(
      "Output (this run)",
    );
    expect(formatReportText(report)).not.toContain("Output (this run)");
  });

  it("prints a bad time as it is instead of throwing", () => {
    const bad = {
      ...report,
      outputTail: [{ id: 1, time: 1e20, level: "info" as const, source: "x", text: "hi" }],
    };
    expect(formatReportText(bad)).toContain("100000000000000000000 info x hi");
  });

  it("says so when the run had no output", () => {
    expect(formatReportText({ ...report, outputTail: [] })).toContain("Nothing in Output");
  });
});

describe("Copy as text options", () => {
  const r: CrashReport = {
    ...report,
    outputTail: [{ id: 1, time: 0, level: "info", source: "x", text: "hi" }],
  };
  it("without 'Include output log' leaves the Output section out", () => {
    expect(formatReportForCopy(r, { includeOutput: false })).not.toContain("Output (this run)");
  });
  it("keeps it for the default, for a ticked box and for options it does not understand", () => {
    for (const o of [undefined, {}, { includeOutput: true }, "junk", null]) {
      expect(formatReportForCopy(r, o)).toContain("Output (this run)");
    }
  });
});

describe("system info", () => {
  const sys: CrashReport = {
    ...report,
    env: { ...report.env, osName: "SteamOS", chrome: "130.0" },
  };
  it("includes the system section by default, with the readable OS name", () => {
    expect(formatReportText(sys)).toContain("OS: SteamOS (x64)");
  });
  it("leaves out every system detail when includeSystem is false", () => {
    const t = formatReportText(sys, { includeSystem: false });
    expect(t).toContain("This computer: not included");
    expect(t).not.toMatch(/Electron|Chromium|x64|SteamOS|Node:/);
  });
  it("prints one line about graphics from the GPU feature status", () => {
    const gpu = {
      gpu_compositing: "enabled",
      webgl: "enabled_on",
      rasterization: "disabled_software",
      video_decode: "unavailable_software",
      "2d_canvas": "enabled",
    };
    expect(formatReportText({ ...sys, env: { ...sys.env, gpu } })).toContain(
      "  Graphics: GPU compositing on, WebGL on, rasterization off, video decode off",
    );
    expect(graphicsSummary(gpu)).toBe(
      "GPU compositing on, WebGL on, rasterization off, video decode off",
    );
  });
  it("graphics: a status Kinetic could not read says so; an old report without it has no line", () => {
    expect(graphicsSummary("unavailable: no GPU")).toBe("unavailable: no GPU");
    expect(graphicsSummary(undefined)).toBeUndefined();
    expect(graphicsSummary({ other: 1 })).toBeUndefined();
    expect(formatReportText(sys)).not.toContain("Graphics:");
  });
  it("leaves graphics out with the rest when includeSystem is false", () => {
    const t = formatReportText(
      { ...sys, env: { ...sys.env, gpu: { webgl: "enabled" } } },
      { includeSystem: false },
    );
    expect(t).not.toContain("Graphics");
  });
  it("an old report without osName still prints its os string", () => {
    expect(formatReportText(report)).toContain("OS: Linux 6 (x64)");
  });
  it("Copy as text passes the option on, and ignores what it does not understand", () => {
    expect(formatReportForCopy(sys, { includeSystem: false })).toContain("not included");
    for (const o of [undefined, {}, { includeSystem: true }, "junk", null]) {
      expect(formatReportForCopy(sys, o)).toContain("OS: SteamOS");
    }
  });
});

describe("checkCopyOptions: the page's options for Copy as text", () => {
  it("accepts nothing, or a plain object of booleans", () => {
    for (const o of [undefined, {}, { includeOutput: false }, { includeSystem: true, x: 1 }]) {
      expect(() => checkCopyOptions(o)).not.toThrow();
    }
  });
  it("rejects anything else", () => {
    for (const o of [
      null,
      "junk",
      1,
      [],
      new Date(),
      { includeOutput: "no" },
      { includeSystem: 0 },
    ]) {
      expect(() => checkCopyOptions(o)).toThrow("expects options");
    }
  });
});
