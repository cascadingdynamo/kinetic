import { arg, expand, git, isMain, readDocMap, readText } from "./lib.ts";

const STALE_AT = 10;

function lineCount(text: string): number {
  return text === "" ? 0 : text.replace(/\n$/, "").split("\n").length;
}

function baseLines(root: string, base: string, file: string): number | undefined {
  try {
    return lineCount(git(root, "show", `${base}:${file}`));
  } catch {
    return undefined;
  }
}

/** Commits touching `code` since the last commit touching `doc`. */
function staleness(root: string, doc: string, code: string[]): number {
  try {
    const last = git(root, "log", "-1", "--format=%H", "--", doc).trim();
    const range = last === "" ? ["HEAD"] : [`${last}..HEAD`];
    const specs = code.map((g) => `:(glob)${g}`);
    return Number(git(root, "rev-list", "--count", ...range, "--", ...specs).trim());
  } catch {
    return 0;
  }
}

export const PERSPECTIVE_DOC = "docs/development/perspective-reviews.md";

/** A reminder, not a gate: merges on base since the commit the last Perspective Review read. */
function perspectiveLine(root: string, base: string): string[] {
  try {
    const doc = readText(root, PERSPECTIVE_DOC);
    const sha = /Last review commit: `([0-9a-f]{7,40})`/.exec(doc)?.[1];
    if (!sha) return [];
    const count = git(root, "rev-list", "--count", "--merges", "--first-parent", `${sha}..${base}`);
    return [
      `Perspective Reviews: ${Number(count.trim())} merged PRs since the last review ` +
        `(checkpoint about 20 substantive ones; [status](${PERSPECTIVE_DOC}#status)).`,
      "",
    ];
  } catch {
    return [];
  }
}

/** Informational only: never throws. */
export function sizeReport(opts: { root: string; base: string }): string {
  const { root, base } = opts;
  try {
    const docs = expand(root, ["README.md", "CLAUDE.md", "docs/**/*.md"]).filter(
      (f) => !/^docs\/(archive|superpowers)\//.test(f),
    );
    const sizes = docs.map((f) => ({
      f,
      n: lineCount(readText(root, f)),
      b: baseLines(root, base, f),
    }));
    const largest = Math.max(0, ...sizes.map((s) => s.n));

    let areas: ReturnType<typeof readDocMap>["areas"] = [];
    try {
      areas = readDocMap(root).areas;
    } catch {}
    const staleOf = (doc: string): { n: number; area: string } | undefined => {
      let best: { n: number; area: string } | undefined;
      for (const a of areas) {
        if (!expand(root, a.docs).includes(doc)) continue;
        const n = staleness(root, doc, a.code);
        if (!best || n > best.n) best = { n, area: a.name };
      }
      return best;
    };

    const rows: string[] = [];
    const stale: string[] = [];
    for (const { f, n, b } of sizes) {
      const flags: string[] = [];
      if (n === largest && n > 0) flags.push("largest");
      if (b !== undefined && b > 0 && (n - b) / b > 0.25) flags.push("grew >25%");
      const delta = b === undefined ? "new" : `${n - b >= 0 ? "+" : ""}${n - b}`;
      const s = staleOf(f);
      if (s && s.n >= STALE_AT)
        stale.push(`- \`${f}\`: ${s.n} commits to \`${s.area}\` code since its last edit`);
      rows.push(
        `| ${f} | ${n} | ${b ?? "-"} | ${delta} | ${flags.join(", ")} | ${s ? s.n : "-"} |`,
      );
    }
    return [
      "### Docs size",
      "",
      "| Doc | Lines | Base | Delta | Flags | Stale commits |",
      "|---|---|---|---|---|---|",
      ...rows,
      "",
      `Stale docs (${STALE_AT}+ commits to their area's code since the doc last changed):`,
      ...(stale.length > 0 ? stale : ["- none"]),
      "",
      ...perspectiveLine(root, base),
      "_Informational only. Size never blocks a merge._",
    ].join("\n");
  } catch (e) {
    return `### Docs size\n\n_Size report unavailable: ${(e as Error).message}_`;
  }
}

if (isMain(import.meta.url)) {
  console.log(sizeReport({ root: process.cwd(), base: arg("--base") ?? "origin/main" }));
}
