import { graphicsSummary } from "../shared/graphics-summary.js";
import type { CrashReport } from "./crash-report.js";
import { redactPaths } from "./sinks.js";

export { graphicsSummary };

/** An ISO time, or the raw value when it isn't a date (report files are not re-validated). */
function isoTime(t: unknown): string {
  const d = new Date(t as number);
  return Number.isNaN(d.getTime()) ? String(t) : d.toISOString();
}

const json = (v: unknown) => JSON.stringify(v);

/**
 * A crash report as plain text for pasting into a message or an issue. The user's home folder is
 * replaced with `~` (same rule as any sink that leaves the machine).
 */
export function formatReportText(
  r: CrashReport,
  opts: { includeOutput?: boolean; includeSystem?: boolean } = {},
): string {
  const lines: string[] = [
    `Kinetic ${r.appVersion} crash report ${r.id}`,
    "",
    "What happened",
    `  Time: ${r.time}`,
    `  Kind: ${r.kind}`,
    `  Where: ${r.proc}`,
    `  Message: ${r.message}`,
  ];
  if (r.stack) lines.push("", "Stack", ...r.stack.split("\n").map((l) => `  ${l}`));
  if (r.details) lines.push("", "Details", `  ${json(r.details)}`);
  if (opts.includeSystem === false) {
    lines.push("", "This computer: not included");
  } else {
    lines.push(
      "",
      "This computer",
      `  OS: ${r.env.osName ?? r.env.os} (${r.env.arch})`,
      `  Node: ${r.env.node}`,
      ...(r.env.electron ? [`  Electron: ${r.env.electron}`] : []),
      ...(r.env.chrome ? [`  Chromium: ${r.env.chrome}`] : []),
      ...(graphicsSummary(r.env.gpu) ? [`  Graphics: ${graphicsSummary(r.env.gpu)}`] : []),
    );
  }
  lines.push(
    "",
    "Recent edits",
    ...(r.recentOperations.length === 0
      ? ["  None"]
      : r.recentOperations.map((o) => `  ${json(o)}`)),
  );
  lines.push(
    "",
    "Recent log",
    ...(r.logTail.length === 0
      ? ["  Nothing logged"]
      : r.logTail.map(
          (e) => `  ${e.t} ${e.level} ${e.proc} ${e.msg}${e.data ? ` ${json(e.data)}` : ""}`,
        )),
  );
  if (opts.includeOutput !== false && r.outputTail) {
    lines.push(
      "",
      "Output (this run)",
      ...(r.outputTail.length === 0
        ? ["  Nothing in Output"]
        : r.outputTail.flatMap((e) => [
            `  ${isoTime(e.time)} ${e.level} ${e.source} ${e.text}`,
            ...(e.detail ? e.detail.split("\n").map((l) => `    ${l}`) : []),
          ])),
    );
  }
  return redactPaths(`${lines.join("\n")}\n`);
}

/**
 * Checks the page's options for "Copy as text": nothing, or a plain object whose known keys are
 * booleans. Anything else throws (the page is not trusted).
 */
export function checkCopyOptions(opts: unknown): void {
  if (opts === undefined) return;
  const plain =
    typeof opts === "object" && opts !== null && Object.getPrototypeOf(opts) === Object.prototype;
  const bad = (k: string) => {
    const v = (opts as Record<string, unknown>)[k];
    return v !== undefined && typeof v !== "boolean";
  };
  if (!plain || bad("includeOutput") || bad("includeSystem")) {
    throw new Error("diagnostics:copyReport expects options like { includeSystem: true }");
  }
}

/** What "Copy as text" puts on the clipboard; `opts` comes from the page, so it is checked. */
export function formatReportForCopy(r: CrashReport, opts: unknown): string {
  const flag = (k: string) =>
    typeof opts === "object" && opts !== null && k in opts
      ? (opts as Record<string, unknown>)[k] !== false
      : true;
  return formatReportText(r, {
    includeOutput: flag("includeOutput"),
    includeSystem: flag("includeSystem"),
  });
}

/** The same report with the home folder replaced by `~` in every string (what the viewer shows). */
export function redactReport(r: CrashReport): CrashReport {
  const walk = (v: unknown): unknown => {
    if (typeof v === "string") return redactPaths(v);
    if (Array.isArray(v)) return v.map(walk);
    if (typeof v === "object" && v !== null) {
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    }
    return v;
  };
  return walk(r) as CrashReport;
}
