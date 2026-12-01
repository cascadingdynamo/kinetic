import { homedir } from "node:os";
import { describe, expect, it } from "vitest";
import type { CrashReport } from "../../src/diagnostics/index.js";
import { formatReportText, redactReport } from "../../src/diagnostics/index.js";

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
