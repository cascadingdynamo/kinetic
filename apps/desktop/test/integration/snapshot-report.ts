/**
 * Pixel comparison of one screenshot against its baseline file, and the self-contained HTML report
 * that shows the result (every PNG inlined, so the file can be published or mailed on its own).
 * Used by app-kit-snapshots.test.ts; the rules mirror golden.test.ts.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import pixelmatch from "pixelmatch";
import { PNG } from "pngjs";

export type ShotStatus = "match" | "changed" | "new" | "updated" | "skipped" | "removed";

export interface ShotResult {
  name: string;
  status: ShotStatus;
  /** Pixels that differ from the baseline (0 for match, new, skipped and removed). */
  differing: number;
  expected?: Buffer;
  /** What the app drew; absent only for "removed" (a shot that is in "before" alone). */
  actual?: Buffer;
  diff?: Buffer;
}

/** Share of nothing: one differing pixel is a failure. Exact pixels are valid only on the machine that made the baseline. */
export const MAX_DIFF_PIXELS = 0;

/** The one pixelmatch setting every comparison uses (baselines, before/after, two captures).
    Exact: no colour threshold, and anti-aliased pixels count too. A threshold (0.1 was used)
    hides small colour changes: the whole-app retheme of the Quiet look moved about two million
    pixels per shot and was reported as 0, so `--update` did not even write the new baseline. */
export const MATCH_OPTIONS = { threshold: 0, includeAA: true } as const;

/**
 * May an `--update` run stamp machine.txt? Only when no test failed and every shot in `shots`
 * has a result, each written or already equal ("updated", "new", "match"): a run that stopped
 * part way must not vouch for baselines it did not make.
 */
export function stampAfterUpdate(
  results: readonly ShotResult[],
  shots: readonly string[],
  failed: boolean,
): boolean {
  if (failed) return false;
  const ok = new Set<ShotStatus>(["updated", "new", "match"]);
  if (!results.every((r) => ok.has(r.status))) return false;
  return shots.every((s) => results.some((r) => r.name === s));
}

export function compareShot(
  name: string,
  actual: Buffer,
  dir: string,
  o: { update: boolean; soft: boolean },
): ShotResult {
  // Only an update creates a baseline: a run without one (another platform or machine) is skipped.
  if (o.soft) return { name, status: "skipped", differing: 0, actual };
  const file = join(dir, `${name}.png`);
  const had = existsSync(file);
  const expected = had ? readFileSync(file) : undefined;
  const write = () => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(file, actual);
  };
  if (!expected) {
    if (!o.update) return { name, status: "skipped", differing: 0, actual };
    write();
    return { name, status: "new", differing: 0, actual };
  }
  const a = PNG.sync.read(actual);
  const e = PNG.sync.read(expected);
  let differing: number;
  let diff: Buffer | undefined;
  if (a.width !== e.width || a.height !== e.height) {
    differing = Math.max(a.width * a.height, e.width * e.height);
  } else {
    const out = new PNG({ width: a.width, height: a.height });
    differing = pixelmatch(a.data, e.data, out.data, a.width, a.height, MATCH_OPTIONS);
    diff = PNG.sync.write(out);
  }
  if (o.update) {
    if (differing > MAX_DIFF_PIXELS) write();
    return {
      name,
      status: differing > MAX_DIFF_PIXELS ? "updated" : "match",
      differing,
      expected,
      actual,
      ...(diff ? { diff } : {}),
    };
  }
  return {
    name,
    status: differing > MAX_DIFF_PIXELS ? "changed" : "match",
    differing,
    expected,
    actual,
    ...(diff ? { diff } : {}),
  };
}

/**
 * Before/after of two images that need not match in size (the smaller is padded with transparent
 * pixels), for reports between two baselines or two commits. "changed" when any pixel differs.
 */
/**
 * Keeps a failing shot: its actual image (and diff, when there is one) under `dir` as
 * `<name>.failed-<time>.png`, so the next run, which rewrites `<name>.actual.png`, can't
 * overwrite the evidence. Returns the paths written.
 */
export function keepFailedShot(r: ShotResult, dir: string, now = new Date()): string[] {
  const stamp = now.toISOString().replace(/[:.]/g, "-");
  const base = join(dir, `${r.name}.failed-${stamp}`);
  mkdirSync(dir, { recursive: true });
  const written: string[] = [];
  if (r.actual) {
    writeFileSync(`${base}.png`, r.actual);
    written.push(`${base}.png`);
  }
  if (r.diff) {
    writeFileSync(`${base}.diff.png`, r.diff);
    written.push(`${base}.diff.png`);
  }
  return written;
}

export function diffBuffers(name: string, expected: Buffer, actual: Buffer): ShotResult {
  const a = PNG.sync.read(actual);
  const e0 = PNG.sync.read(expected);
  const width = Math.max(a.width, e0.width);
  const height = Math.max(a.height, e0.height);
  const pad = (
    p: PNG | ReturnType<typeof PNG.sync.read>,
  ): PNG | ReturnType<typeof PNG.sync.read> => {
    if (p.width === width && p.height === height) return p;
    const out = new PNG({ width, height });
    PNG.bitblt(p, out, 0, 0, p.width, p.height, 0, 0);
    return out;
  };
  const pa = pad(a);
  const e = pad(e0);
  const out = new PNG({ width, height });
  const differing = pixelmatch(pa.data, e.data, out.data, width, height, MATCH_OPTIONS);
  return {
    name,
    status: differing > MAX_DIFF_PIXELS ? "changed" : "match",
    differing,
    expected: PNG.sync.write(e),
    actual: PNG.sync.write(pa),
    diff: PNG.sync.write(out),
  };
}

// ---- changed regions: the parts of the page that differ, cropped, so they read at any width ----

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
const CELL = 40;
const PAD = 16;
const MAX_REGIONS = 8;

/** Boxes around the differing areas of a diff image (pixelmatch marks them red). */
export function changedRegions(diffPng: Buffer): Box[] {
  const d = PNG.sync.read(diffPng);
  const cols = Math.ceil(d.width / CELL);
  const rows = Math.ceil(d.height / CELL);
  const hot = new Uint8Array(cols * rows);
  for (let y = 0; y < d.height; y++) {
    for (let x = 0; x < d.width; x++) {
      const i = (y * d.width + x) * 4;
      // pixelmatch's diff colour is pure red (255, 0, 0); unchanged pixels are faded greys
      if (d.data[i] === 255 && d.data[i + 1] === 0 && d.data[i + 2] === 0) {
        hot[Math.floor(y / CELL) * cols + Math.floor(x / CELL)] = 1;
      }
    }
  }
  // connected groups of hot cells (8 neighbours, plus one cell of slack so a glyph run stays whole)
  const seen = new Uint8Array(cols * rows);
  const boxes: Box[] = [];
  for (let start = 0; start < hot.length; start++) {
    if (!hot[start] || seen[start]) continue;
    let minC = cols;
    let maxC = 0;
    let minR = rows;
    let maxR = 0;
    const stack = [start];
    seen[start] = 1;
    while (stack.length) {
      const c = stack.pop() as number;
      const cx = c % cols;
      const cy = Math.floor(c / cols);
      minC = Math.min(minC, cx);
      maxC = Math.max(maxC, cx);
      minR = Math.min(minR, cy);
      maxR = Math.max(maxR, cy);
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const nx = cx + dx;
          const ny = cy + dy;
          if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
          const n = ny * cols + nx;
          if (hot[n] && !seen[n]) {
            seen[n] = 1;
            stack.push(n);
          }
        }
      }
    }
    const x = Math.max(0, minC * CELL - PAD);
    const y = Math.max(0, minR * CELL - PAD);
    boxes.push({
      x,
      y,
      w: Math.min(d.width, (maxC + 1) * CELL + PAD) - x,
      h: Math.min(d.height, (maxR + 1) * CELL + PAD) - y,
    });
  }
  boxes.sort((a, b) => a.y - b.y || a.x - b.x);
  if (boxes.length <= MAX_REGIONS) return boxes;
  // too many: one box around everything
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  return [
    {
      x,
      y,
      w: Math.max(...boxes.map((b) => b.x + b.w)) - x,
      h: Math.max(...boxes.map((b) => b.y + b.h)) - y,
    },
  ];
}

function crop(png: Buffer, b: Box): Buffer {
  const src = PNG.sync.read(png);
  const out = new PNG({ width: b.w, height: b.h });
  PNG.bitblt(src, out, b.x, b.y, b.w, b.h, 0, 0);
  return PNG.sync.write(out);
}

// ---- the report ----

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const uri = (png: Buffer) => `data:image/png;base64,${png.toString("base64")}`;

const LABEL: Record<ShotStatus, string> = {
  match: "Match",
  changed: "Changed",
  new: "New",
  updated: "Updated",
  skipped: "Skipped",
  removed: "Removed",
};

function figure(caption: string, png: Buffer | undefined, alt: string): string {
  if (!png) return `<figure><figcaption>${caption}</figcaption><p class="none">none</p></figure>`;
  return `<figure><figcaption>${caption}</figcaption><img src="${uri(png)}" alt="${esc(alt)}"></figure>`;
}

function triple(
  name: string,
  e: Buffer | undefined,
  a: Buffer | undefined,
  d: Buffer | undefined,
): string {
  return `<div class="triple">${figure("Before", e, `${name} before`)}${figure("After", a, `${name} after`)}${figure("Diff", d, `${name} diff`)}</div>`;
}

function section(r: ShotResult): string {
  const head = `<header><h2>${esc(r.name)}</h2><span class="badge ${r.status}">${LABEL[r.status]}</span><span class="count">${r.differing} px differ</span></header>`;
  if (r.status === "removed") {
    return `<section class="${r.status}">${head}<p class="note">Only in "before": this shot is gone.</p><details open><summary>Image</summary>${figure("Before", r.expected, `${r.name} before`)}</details></section>`;
  }
  if (r.status === "match" || r.status === "skipped" || r.status === "new") {
    const note =
      r.status === "skipped"
        ? `<p class="note">Not compared: no baseline for this machine. This is what the app drew.</p>`
        : r.status === "new"
          ? `<p class="note">No baseline existed; this image was saved as the first one.</p>`
          : "";
    return `<section class="${r.status}">${head}${note}<details${r.status === "match" ? "" : " open"}><summary>Image</summary>${figure("Now", r.actual, `${r.name} now`)}</details></section>`;
  }
  let regions = "";
  if (r.diff) {
    const boxes = changedRegions(r.diff);
    regions = boxes
      .map(
        (b, i) =>
          `<h3>Change ${i + 1} of ${boxes.length}</h3>${triple(
            `${r.name} change ${i + 1}`,
            r.expected ? crop(r.expected, b) : undefined,
            r.actual ? crop(r.actual, b) : undefined,
            crop(r.diff as Buffer, b),
          )}`,
      )
      .join("");
  } else {
    regions = `<p class="note">The image size changed, so there is no pixel diff.</p>`;
  }
  return `<section class="${r.status}">${head}${regions}<details><summary>Whole image</summary>${triple(r.name, r.expected, r.actual, r.diff)}</details></section>`;
}

export function renderReport(results: ShotResult[]): string {
  const counts = (["changed", "updated", "new", "removed", "match", "skipped"] as ShotStatus[])
    .map((s) => [s, results.filter((r) => r.status === s).length] as const)
    .filter(([, n]) => n > 0)
    .map(([s, n]) => `<span class="badge ${s}">${n} ${LABEL[s].toLowerCase()}</span>`)
    .join("");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Kit snapshots</title>
<style>
:root {
  --bg: #f6f7f9; --panel: #ffffff; --line: #d5d9e0; --text: #1c2026; --dim: #5a6270;
  --ok: #1d7a46; --ok-bg: #dff3e7; --warn: #8a5a00; --warn-bg: #fbecc8;
  --bad: #b3261e; --bad-bg: #fbdcd9; --info: #345a99; --info-bg: #dde7f8;
  --radius: 6px; --gutter: 16px;
}
@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) {
    --bg: #14171c; --panel: #1d2128; --line: #343b46; --text: #e6e9ee; --dim: #9aa3b0;
    --ok: #6fd39a; --ok-bg: #153a27; --warn: #f0c36a; --warn-bg: #3d2f0c;
    --bad: #ff8f87; --bad-bg: #471a17; --info: #8db4f2; --info-bg: #1b2c4a;
  }
}
:root[data-theme="dark"] {
  --bg: #14171c; --panel: #1d2128; --line: #343b46; --text: #e6e9ee; --dim: #9aa3b0;
  --ok: #6fd39a; --ok-bg: #153a27; --warn: #f0c36a; --warn-bg: #3d2f0c;
  --bad: #ff8f87; --bad-bg: #471a17; --info: #8db4f2; --info-bg: #1b2c4a;
}
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--text); font: 16px/1.5 system-ui, sans-serif; }
main { max-width: 1500px; margin: 0 auto; padding: 24px var(--gutter) 48px; }
h1 { font-size: 1.5rem; margin: 0 0 8px; }
h2 { font-size: 1.15rem; margin: 0; }
h3 { font-size: 1rem; margin: 20px 0 8px; color: var(--dim); }
.summary { display: flex; flex-wrap: wrap; gap: 8px; margin: 0 0 24px; }
section { background: var(--panel); border: 1px solid var(--line); border-radius: var(--radius); padding: var(--gutter); margin: 0 0 20px; }
header { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
.count { color: var(--dim); font-size: .9rem; }
.badge { display: inline-block; padding: 2px 10px; border-radius: 999px; font-size: .85rem; font-weight: 600; }
.badge.match { background: var(--ok-bg); color: var(--ok); }
.badge.changed { background: var(--bad-bg); color: var(--bad); }
.badge.updated, .badge.new, .badge.removed { background: var(--warn-bg); color: var(--warn); }
.badge.skipped { background: var(--info-bg); color: var(--info); }
.note { color: var(--dim); margin: 8px 0; }
.triple { display: grid; grid-template-columns: 1fr; gap: 12px; }
figure { margin: 0; min-width: 0; }
figcaption { font-size: .85rem; font-weight: 600; color: var(--dim); margin: 0 0 4px; }
img { display: block; max-width: 100%; height: auto; border: 1px solid var(--line); border-radius: 4px; background: #000; }
.none { color: var(--dim); margin: 0; }
details { margin-top: 12px; }
summary { cursor: pointer; color: var(--dim); padding: 4px 0; }
@media (min-width: 1100px) { .triple { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
</style>
</head>
<body>
<main>
<h1>Kit snapshots</h1>
<div class="summary">${counts}</div>
${results.map(section).join("\n")}
</main>
</body>
</html>
`;
}

export function writeReport(results: ShotResult[], file: string): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, renderReport(results));
}
