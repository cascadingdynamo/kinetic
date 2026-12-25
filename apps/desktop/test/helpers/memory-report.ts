/** The memory measurement's result as Markdown: medians over the repeats, and their spread. */
import type { ExportState } from "../../src/shared/exports.js";
import { KINDS, type Kind, type Look, type Memory } from "./memory-watch.js";

export const PHASES = [
  "import",
  "idle editing",
  "preview",
  "export from the app",
  "export",
] as const;
export interface PhaseResult {
  phase: (typeof PHASES)[number];
  /** "ok", or why there is no whole measurement: out of memory, out of time, not run. */
  result: string;
  seconds?: number;
  before?: Memory;
  peak?: Memory;
  settled?: Memory;
}
export interface CaseResult {
  /** "10 × 48 MP JPEG". */
  name: string;
  width: number;
  height: number;
  fileMb?: number;
  runs: { load: number; phases: PhaseResult[] }[];
}
export interface MemoryResult {
  computer: string;
  started: string;
  options: unknown;
  cases: CaseResult[];
}

export const COLUMNS: Record<Kind | "total", string> = {
  main: "Main",
  page: "Page and its worker",
  renderHost: "Render host",
  gpu: "GPU",
  other: "Other",
  total: "Total",
};

/** Why an export from the app that came to `end` has no figures worth keeping, if it has none.
    `looks`: from the last one before it on. */
export function notExported(end: ExportState | null, looks: readonly Look[]): string | undefined {
  if (end?.state !== "done") return `no export was saved: ${JSON.stringify(end)}`;
  if (end.failedClips) return `${end.failedClips} clips are not in the video`;
  const before = new Set(looks[0]?.processes.map((p) => p.pid));
  // a look in which it ended has no figure for it
  const own = looks.some((l) =>
    l.processes.some((p) => p.kind === "renderHost" && Number.isFinite(p.mb) && !before.has(p.pid)),
  );
  return own ? undefined : "the export's process was never seen";
}

export function median(values: readonly number[]): number {
  const v = values.toSorted((a, b) => a - b);
  const half = v.length >> 1;
  return v.length % 2 ? (v[half] as number) : ((v[half - 1] as number) + (v[half] as number)) / 2;
}
/** "120 (110–131)": the median and, of more than one, the lowest and the highest. */
function spread(values: readonly number[], digits = 0): string {
  if (values.length === 0) return "–";
  const say = (n: number) => n.toFixed(digits);
  const range = `(${say(Math.min(...values))}–${say(Math.max(...values))})`;
  return values.length === 1 ? say(median(values)) : `${say(median(values))} ${range}`;
}

function cell(runs: readonly PhaseResult[], kind: Kind | "total"): string {
  // a run can lack a figure (NaN, null once saved): seen in export, whose processes end meanwhile
  const at = (when: "before" | "peak" | "settled") =>
    runs.map((r) => r[when]?.[kind]).filter((n): n is number => Number.isFinite(n));
  const middle = (v: number[]) => (v.length ? median(v).toFixed(0) : "–");
  const peak = kind === "total" ? spread(at("peak")) : middle(at("peak"));
  return `${middle(at("before"))} / **${peak}** / ${middle(at("settled"))}`;
}

export function markdown(r: MemoryResult): string {
  const kinds = [...KINDS, "total"] as const;
  const lines = [
    "# Memory with large pictures",
    "",
    `${r.computer}. Started ${r.started}.`,
    "",
    "MB of physical footprint: before / **peak** / settled, medians over the runs that ended well,",
    "or of all runs when none did. In brackets the lowest and the highest. The total counts shared",
    "memory once, so it isn't the sum. An export from the app runs beside the open app, in a render",
    "host of its own. The last export runs by itself, with the app closed. Each has ended by the time",
    "its memory has settled.",
    "",
    `| Pictures | Phase | Result | Seconds | ${kinds.map((k) => COLUMNS[k]).join(" | ")} |`,
    `|---|---|---|---|${kinds.map(() => "---|").join("")}`,
  ];
  for (const c of r.cases)
    for (const phase of PHASES) {
      const all = c.runs.flatMap((x) => x.phases.filter((p) => p.phase === phase));
      const well = all.filter((p) => p.result === "ok");
      const runs = well.length ? well : all;
      const other = [...new Set(all.map((p) => p.result))].filter((x) => x !== "ok");
      const said = other.map((x) => x.replaceAll("|", "/").replace(/\s+/g, " ")).join("; ");
      const result = `${well.length} of ${all.length} ok${said && `: ${said}`}`;
      const seconds = spread(
        runs.flatMap((p) => p.seconds ?? []),
        1,
      );
      const cells = kinds.map((k) => cell(runs, k));
      lines.push(`| ${[c.name, phase, result, seconds, ...cells].join(" | ")} |`);
    }
  return `${lines.join("\n")}\n`;
}
