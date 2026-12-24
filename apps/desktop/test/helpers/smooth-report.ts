/**
 * What `npm run measure:export-smooth` makes of its numbers. The limits were set before the first
 * measurement. From the export design (docs/superpowers/specs/2026-12-21-m4-export-design.md, "Not
 * tested"): slow frames (95th percentile) within 20 ms or 1.5 times those without an export, at
 * most one frame over 100 ms a minute, main's lag (99th percentile) under 50 ms. The design names
 * none for the two others, so they take the repository's own: the frame after an input ends within
 * 50 ms (the Timeline's frame ceiling, frame-ceiling.ts), and the Preview's next picture comes within two
 * frames of a 30 fps project (more is "Dropping frames", clock.ts), or 1.5 times without.
 */

/** One stretch of one kind of editing, in ms. */
export interface Stretch {
  round: number;
  kind: string;
  exporting: boolean;
  /** Between the page's animation frames. */
  gaps: number[];
  /** From an input event to the end of the page's next frame, whether or not the change is in it. */
  inputs: number[];
  /** Between the Preview's pictures. */
  pictures: number[];
  /** Each block of sound given to the output: "late" went without a sound that wasn't there in
      time, "held" came after a gap. */
  sound: ("ok" | "late" | "held")[];
  /** Main's event loop, 99th percentile. */
  mainLag: number;
  /** Between the frames that were really painted, after the graphics process: only on a change, so
      it says something only while playing. */
  painted: number[];
  /** Frames the export finished a second. */
  exported: number;
  /** The computer's load average (1 minute). */
  load: number;
}

export function percentile(values: readonly number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] ?? Number.NaN;
}
export function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const [low, high] = [sorted[(sorted.length - 1) >> 1], sorted[sorted.length >> 1]];
  return ((low ?? Number.NaN) + (high ?? Number.NaN)) / 2;
}

/** Too few say nothing: a drag shows a new picture only where the playhead moves. */
const FEWEST = 10;
export const p95 = (values: readonly number[]) =>
  values.length < FEWEST ? Number.NaN : percentile(values, 0.95);
const plays = (s: Stretch) => s.kind === "play" || s.kind === "whole";
export const FRAME = { name: "frame p95", of: (s: Stretch) => p95(s.gaps), floor: 20, times: 1.5 };
export const LAG = { name: "main lag p99", of: (s: Stretch) => s.mainLag, floor: 50, times: 0 };
export const MEASURES = [
  FRAME,
  {
    name: "paint p95",
    of: (s: Stretch) => (plays(s) ? p95(s.painted) : Number.NaN),
    floor: 20,
    times: 1.5,
  },
  { name: "input p95", of: (s: Stretch) => p95(s.inputs), floor: 50, times: 1.5 },
  { name: "picture p95", of: (s: Stretch) => p95(s.pictures), floor: 2000 / 30, times: 1.5 },
  LAG,
];

/**
 * "ok": the median with an export is within the limit, and so is every round but one. "worse": it
 * is over, and the rounds with an export don't overlap those without. Anything else is "unclear":
 * the noise covers it.
 */
export function verdict(without: number[], withExport: number[], limit: number) {
  const over = withExport.filter((v) => v > limit).length;
  if (median(withExport) <= limit) return over <= 1 ? "ok" : "unclear";
  return Math.min(...withExport) > Math.max(...without) ? "worse" : "unclear";
}

const ms = (v: number) => v.toFixed(1);
const spread = (v: number[]) => `${ms(median(v))} (${ms(Math.min(...v))}–${ms(Math.max(...v))})`;

/** Medians of the rounds, with the lowest and highest round, as a Markdown table. */
export function report(all: readonly Stretch[]): string {
  const lines = [
    "| Editing | Measure (ms) | Without export | With export | Limit | |",
    "|---|---|---|---|---|---|",
  ];
  for (const kind of new Set(all.map((s) => s.kind))) {
    const arm = (exporting: boolean) =>
      all.filter((s) => s.kind === kind && s.exporting === exporting);
    const [off, on] = [arm(false), arm(true)];
    for (const m of MEASURES) {
      // a stretch without input, or without a new picture, has no such number
      const [a, b] = [off, on].map((arm) => arm.map(m.of).filter(Number.isFinite)) as [
        number[],
        number[],
      ];
      if (!a.length || !b.length) continue;
      const limit = Math.max(m.floor, m.times * median(a));
      lines.push(
        `| ${kind} | ${m.name} | ${spread(a)} | ${spread(b)} | ${ms(limit)} | ${verdict(a, b, limit)} |`,
      );
    }
  }
  for (const exporting of [false, true]) {
    const arm = all.filter((s) => s.exporting === exporting);
    const gaps = arm.flatMap((s) => s.gaps);
    const minutes = gaps.reduce((n, g) => n + g, 0) / 60_000;
    // a kind of editing lasts under a minute in all, too short to hold it to "one a minute"
    const long = arm.flatMap((s) => s.gaps.filter((g) => g > 100).map(() => s.kind));
    const sound = arm.filter(plays).flatMap((s) => s.sound);
    const count = (what: string) => sound.filter((b) => b === what).length;
    const waits = arm.filter((s) => plays(s) || s.kind === "scrub").flatMap((s) => s.pictures);
    lines.push(
      "",
      `${exporting ? "With" : "Without"} export: ${long.length} frames over 100 ms${long.length ? ` (${long.join(", ")})` : ""} in ${minutes.toFixed(1)} minutes of all editing (limit 1 a minute), longest ${ms(Math.max(...gaps))} ms; load ${spread(arm.map((s) => s.load))}${exporting ? `; exported frames a second ${spread(arm.filter((s) => s.kind !== "whole").map((s) => s.exported))}` : ""}.`,
      `Playing: ${sound.length} blocks of sound, ${count("late")} late, ${count("held")} after a gap. Longest wait for a new Preview picture while playing or scrubbing: ${ms(Math.max(...waits))} ms.`,
    );
  }
  return lines.join("\n");
}
