/**
 * What `npm run measure:export-long` makes of its numbers. The limits are the export design's
 * (docs/superpowers/specs/2026-12-21-m4-export-design.md, Task 1), set before anything was measured:
 * - memory, all processes together: under 100 MB more in the last quarter of the export than in the
 *   first (the median of each), and under 1.5 GB at the peak;
 * - editing beside it: slow frames (95th percentile) within 20 ms or 1.5 times those without an
 *   export, in its first seconds and during the check at its end too; at most one frame over 100 ms
 *   a minute; main's lag (99th percentile) under 50 ms;
 * - every frame is in the file, and the beats are where export-sound.test.ts accepts them.
 *
 * Two more rows say that the numbers are of the two together: the export drew in every stretch
 * before its check, and the Preview showed new pictures. What the file's pictures show isn't
 * compared with anything.
 */
import type { ExportState } from "../../src/shared/exports.js";
import { type Beat, inPlace, lastsAs } from "./beats.js";
import { COLUMNS } from "./memory-report.js";
import { KINDS, type Look, memoryOf, peakOf, type TimedLook } from "./memory-watch.js";
import { FRAME, LAG, median, p95, report, type Stretch } from "./smooth-report.js";

/** MB (2^20 bytes), as the looks have them. */
const MOST_GROWTH = 100;
const MOST_MEMORY = 1536;

const PARTS = ["start", "drawing", "check"] as const;
export interface LongStretch extends Stretch {
  /** What the export did when the stretch began: its first seconds, drawing, or checking the
      written file. Left out: none ran. */
  part?: (typeof PARTS)[number];
  /** How much of the video was drawn by then, 0 to 1. */
  at: number;
}

export interface LongRun {
  /** The project's. */
  frames: number;
  fps: number;
  stretches: LongStretch[];
  looks: TimedLook[];
  /** When Export was pressed, the first frame and the last one were drawn, and the file was saved. */
  times: Record<"pressed" | "drawing" | "checking" | "saved", number>;
  file: {
    bytes: number;
    /** What the app reckons with for a video of its size and length. */
    estimate: number;
    /** Those that could be decoded, each at a time of its own. */
    pictures: number;
    pictureSeconds: number;
    soundSeconds: number;
    /** The first and the last, on each side. */
    beats: Pick<Beat, "off" | "level">[];
    /** What the app itself says of the file. */
    sound: Extract<ExportState, { state: "done" }>["sound"];
    failedClips: number;
  };
}

const table = (...rows: string[][]) =>
  rows.flatMap((r, i) => (i ? [r] : [r, r.map(() => "---")])).map((r) => `| ${r.join(" | ")} |`);
/** A dash for what wasn't measured. */
const say = (n: number, digits = 1) => (Number.isFinite(n) ? n.toFixed(digits) : "–");
const megabytes = (bytes: number) => `${say(bytes / 1e6)} MB`;
const gapsOf = (some: readonly LongStretch[]) => some.flatMap((s) => s.gaps);
const longOnes = (gaps: readonly number[]) => gaps.filter((g) => g > 100).length;
const highest = (values: readonly number[]) => Math.max(...values.filter(Number.isFinite));
const withoutPage = (l: Look) => memoryOf(l).total - memoryOf(l).page;

/** The run as Markdown, and the limits it is over. */
export function longReport(run: LongRun): { text: string; over: string[] } {
  const { frames, fps, stretches, file } = run;
  const { pressed, drawing, checking, saved } = run.times;
  const limits: [what: string, found: string, allowed: string, ok: boolean][] = [];

  // a process that ends during a look can lack its figure
  const looks = run.looks.filter((l) => Object.values(memoryOf(l)).every(Number.isFinite));
  // the last look: the page grows while it is edited, so earlier ones are too low
  const before = looks.filter((l) => l.at < pressed).slice(-1);
  const during = looks.filter((l) => l.at >= pressed && l.at <= saved);
  const quarter = (n: number) =>
    during.filter((l) => Math.floor((4 * (l.at - pressed)) / (saved - pressed)) === n);
  // from the last look before it on: a process's own highest counts only if it rose since
  const peak = peakOf([...before, ...during]);
  const top = during.filter((l) => l.totalMb === peak.total).slice(0, 1);
  const memoryRow = (name: string, of: (l: Look) => number, most: number) => {
    const [idle = 0, first = 0, last = 0, atTop = 0, rest = 0] = [
      ...[before, quarter(0), quarter(3), top],
      looks.filter((l) => l.at > saved),
    ].map((some) => median(some.map(of)));
    return { name, numbers: [idle, first, last, last - first, most, atTop - idle, rest] };
  };
  const total = memoryRow(COLUMNS.total, (l) => l.totalMb, peak.total);
  const memory = [
    ...KINDS.map((kind) => memoryRow(COLUMNS[kind], (l) => memoryOf(l)[kind], peak[kind])),
    total,
    memoryRow("Total without the page", withoutPage, highest(during.map(withoutPage))),
  ];
  const growth = total.numbers[3] ?? Number.NaN;
  limits.push(
    [
      "memory, last quarter against the first",
      `${say(growth, 0)} MB more`,
      `under ${MOST_GROWTH} MB`,
      growth < MOST_GROWTH,
    ],
    [
      "memory, highest",
      `${say(peak.total, 0)} MB`,
      `under ${MOST_MEMORY} MB`,
      peak.total < MOST_MEMORY,
    ],
  );

  const beside = stretches.filter((s) => s.part);
  const parts = PARTS.map((part) => beside.filter((s) => s.part === part));
  const arms = [stretches.filter((s) => !s.part), ...parts, beside];
  const kinds = [...new Set(stretches.map((s) => s.kind))];
  const slow = kinds.map((kind) => {
    const numbers = arms.map((some) => p95(gapsOf(some.filter((s) => s.kind === kind))));
    const limit = Math.max(FRAME.floor, FRAME.times * (numbers[0] ?? Number.NaN));
    // not every kind fits in a short part
    const most = highest(numbers.slice(1));
    limits.push([`slow frames, ${kind}`, `${say(most)} ms`, `${say(limit)} ms`, most <= limit]);
    return [kind, ...[...numbers, limit].map((n) => say(n))];
  });
  const gaps = gapsOf(beside);
  const minutes = gaps.reduce((n, g) => n + g, 0) / 60_000;
  const lag = highest(beside.map((s) => s.mainLag));
  const drew = Math.min(...beside.filter((s) => s.part !== "check").map((s) => s.exported));
  const shows = stretches.filter((s) => s.kind === "play" || s.kind === "scrub");
  const shown = Math.min(...shows.map((s) => s.pictures.length));
  limits.push(
    [
      "frames over 100 ms",
      `${longOnes(gaps)} in ${say(minutes)} minutes`,
      "1 a minute",
      longOnes(gaps) <= Math.max(1, minutes),
    ],
    ["main's lag", `${say(lag)} ms`, `under ${LAG.floor} ms`, lag < LAG.floor],
    [
      "stretches beside start, drawing and check",
      parts.map((some) => some.length).join(", "),
      "1 each",
      parts.every((some) => some.length > 0),
    ],
    [
      "frames the export drew a second",
      `${say(drew)} or more in each stretch before the check`,
      "above 0",
      drew > 0,
    ],
    [
      "new pictures, playing and scrubbing",
      `${say(shown, 0)} or more in each stretch`,
      "above 0",
      shown > 0,
    ],
  );

  const [length, picture, sound] = [frames / fps, file.pictureSeconds, file.soundSeconds];
  const { broken = 0, silent = true, unlike = null } = file.sound ?? {};
  limits.push(
    ["frames in the file", `${file.pictures}`, `${frames}`, file.pictures === frames],
    [
      "length of the picture",
      `${say(picture, 3)} s`,
      `${say(length, 3)} s`,
      Math.abs(picture - length) < 0.5 / fps,
    ],
    ["length of the sound", `${say(sound, 3)} s`, "the picture's", lastsAs(sound, picture)],
    [
      "first and last beat",
      file.beats.map((b) => `${b.off} (${say(b.level, 2)} times as loud)`).join(", "),
      "1 sample off, 0.9 to 1.1 times",
      file.beats.length > 0 && file.beats.every(inPlace),
    ],
    [
      "sound as mixed",
      `${silent ? "silent, " : ""}${unlike ?? "?"} places unlike it, ${broken} clips broken`,
      "0 and 0",
      unlike === 0 && !broken && !silent,
    ],
    ["clips that failed", `${file.failedClips}`, "0", file.failedClips === 0],
  );

  const over = limits.filter(([, , , ok]) => !ok).map(([what]) => what);
  const seconds = (from: number, to: number) => `${say((to - from) / 1000)} s`;
  const rounds = [...new Set(stretches.map((s) => s.round))].map((round) => {
    const some = stretches.filter((s) => s.round === round);
    const { part, at = 0, load = Number.NaN } = some[0] ?? {};
    return [
      ...[`${round}`, part ? `${part}, ${Math.floor(100 * at)}%` : "without"],
      ...kinds.map((kind) => say(p95(gapsOf(some.filter((s) => s.kind === kind))))),
      say(highest(gapsOf(some))),
      say(highest(some.map((s) => s.mainLag))),
      say(load),
    ];
  });
  const text = [
    `${seconds(pressed, saved)} from start to saved: ${seconds(pressed, drawing)} to the first frame, ${seconds(drawing, checking)} drawing (${say((1000 * frames) / (checking - drawing), 0)} frames a second), ${seconds(checking, saved)} checking. ${megabytes(file.bytes)}; the app reckons with ${megabytes(file.estimate)}.`,
    "",
    over.length ? `Over: ${over.join("; ")}.` : "Every limit holds.",
    "",
    ...table(
      ["Limit", "Found", "Allowed", ""],
      ...limits.map(([what, found, allowed, ok]) => [what, found, allowed, ok ? "ok" : "**over**"]),
    ),
    "",
    ...table(
      ["Frame p95 (ms)", "Without", "Start", "Drawing", "Check", "Whole export", "Limit"],
      ...slow,
    ),
    "",
    ...table(
      [
        ...["Memory (MB)", "Before", "First quarter", "Last quarter", "More", "Highest"],
        ...["Added at the highest total", "After"],
      ],
      ...memory.map(({ name, numbers }) => [name, ...numbers.map((n) => say(n, 0))]),
    ),
    "",
    ...table(
      ["Round", "Export", ...kinds.map((k) => `${k} p95`), "Longest", "Main's lag", "Load"],
      ...rounds,
    ),
    "",
    report(stretches),
  ].join("\n");
  return { text, over };
}
