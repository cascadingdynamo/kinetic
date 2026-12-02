/**
 * Writes the before/after/diff report between any two sets of kit snapshots.
 * Usage (through `npm run kit:snapshots -- --compare <before> <after> [out.html]`):
 * each side is a folder of PNGs or a git ref (a commit, tag or branch), whose baselines for this
 * platform are read from test/kit-snapshots/<platform>/ at that ref. `.` means the working tree.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { diffBuffers, type ShotResult, writeReport } from "./snapshot-report.js";

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "..", "..", "..", "..");
const rel = `apps/desktop/test/kit-snapshots/${process.platform}`;

/** name -> PNG bytes for one side. */
function load(side: string): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  const dir = side === "." ? join(repo, rel) : resolve(side);
  if (existsSync(dir) && statSync(dir).isDirectory()) {
    for (const f of readdirSync(dir)) {
      if (f.endsWith(".png") && !f.endsWith(".diff.png"))
        out.set(f.slice(0, -4), readFileSync(join(dir, f)));
    }
    return out;
  }
  if (side.startsWith("-")) fail(`"${side}" is not a folder or a git ref`);
  const git = (...a: string[]) =>
    execFileSync("git", ["-C", repo, ...a], {
      maxBuffer: 1 << 28,
      stdio: ["ignore", "pipe", "pipe"],
    });
  try {
    git("rev-parse", "--verify", "--quiet", "--end-of-options", `${side}^{commit}`);
  } catch {
    fail(`"${side}" is neither a folder nor a git ref (commit, tag or branch)`);
  }
  let names: string[];
  try {
    names = git("ls-tree", "--name-only", `${side}:${rel}`).toString().split("\n");
  } catch {
    fail(`${side} has no kit snapshots for ${process.platform} (${rel})`);
  }
  for (const f of names) {
    if (f.endsWith(".png")) out.set(f.slice(0, -4), git("show", `${side}:${rel}/${f}`));
  }
  return out;
}

function fail(message: string): never {
  console.error(`kit:snapshots --compare: ${message}`);
  process.exit(2);
}

const [before, after, outArg] = process.argv.slice(2);
if (!before || !after) {
  console.error(
    "usage: kit:snapshots -- --compare <before> <after> [out.html]  (folder, git ref, or .)",
  );
  process.exit(2);
}
const b = load(before);
const a = load(after);
const results: ShotResult[] = [];
for (const [name, actual] of a) {
  const expected = b.get(name);
  results.push(
    expected ? diffBuffers(name, expected, actual) : { name, status: "new", differing: 0, actual },
  );
}
// a shot only in "before" is reported too, not dropped
for (const [name, expected] of b)
  if (!a.has(name)) results.push({ name, status: "removed", differing: 0, expected });
const out = resolve(outArg ?? join(repo, "apps/desktop/test/kit-snapshots/out/kit-compare.html"));
writeReport(results, out);
console.log(`report: ${out}`);
