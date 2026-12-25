// Measures how much memory large pictures cost in the real app: import, idle editing, Preview, and
// export from the app and with it closed, each on its own. Mac only (what is counted, and what
// isn't: apps/desktop/test/helpers/memory-watch.ts). Never part of a check: the window test skips
// itself without this script's variable. It opens hidden windows and can run for over an hour.
// Usage: npm run measure:import-memory [-- --sizes 12,24,48,max] [--formats jpeg,png]
//   [--counts 1,10] [--repeat 3] [--min-free-gb 2] [--out <folder outside the repository>]
import { spawnSync } from "node:child_process";
import { mkdirSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { isMain } from "./is-main.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

const numbers = (whole) => (text) =>
  text.split(",").map((x) => {
    const n = Number(x);
    if (!(n > 0) || !Number.isFinite(n) || (whole && !Number.isInteger(n)))
      throw new Error(`"${x}" is not a ${whole ? "whole " : ""}number above 0`);
    return n;
  });
const one = (read) => (text) => {
  const all = read(text);
  if (all.length !== 1) throw new Error(`"${text}" is not one number`);
  return all[0];
};
const OPTIONS = {
  "--sizes": ["sizes", (t) => t.split(",").map((x) => (x === "max" ? x : numbers(false)(x)[0]))],
  "--formats": [
    "formats",
    (t) =>
      t.split(",").map((x) => {
        if (x !== "jpeg" && x !== "png") throw new Error(`"${x}" is not jpeg or png`);
        return x;
      }),
  ],
  "--counts": ["counts", numbers(true)],
  "--repeat": ["repeat", one(numbers(true))],
  "--min-free-gb": ["minFreeGb", one(numbers(false))],
  "--out": ["out", (t) => t],
};

/** The run the arguments ask for; throws what is wrong with them. */
export function parseArgs(argv) {
  const run = {
    sizes: [12, 24, 48, "max"],
    formats: ["jpeg", "png"],
    counts: [1, 10],
    repeat: 3,
    minFreeGb: 2,
  };
  for (let i = 0; i < argv.length; i += 2) {
    const option = OPTIONS[argv[i]];
    if (!option) throw new Error(`unknown argument ${argv[i]}`);
    if (!argv[i + 1]) throw new Error(`${argv[i]} needs a value`);
    run[option[0]] = option[1](argv[i + 1]);
  }
  return run;
}

/** Whether `path` is `root` or in it. */
export function isInside(root, path) {
  const way = relative(root, path);
  return way !== ".." && !way.startsWith(`..${sep}`) && !isAbsolute(way);
}

function main() {
  if (process.platform !== "darwin") {
    console.error("measure:import-memory: only on a Mac (it uses footprint, vm_stat and sips)");
    process.exit(2);
  }
  let run;
  try {
    run = parseArgs(process.argv.slice(2));
    const stamp = new Date().toISOString().slice(0, 19).replaceAll(":", "-");
    run.out = resolve(run.out ?? join(tmpdir(), "kinetic-import-memory", stamp));
    if (isInside(ROOT, run.out)) throw new Error("--out must be outside the repository");
    mkdirSync(run.out, { recursive: true });
    run.out = realpathSync(run.out);
    if (isInside(realpathSync(ROOT), run.out))
      throw new Error("--out must be outside the repository");
  } catch (e) {
    console.error(`measure:import-memory: ${e.message}`);
    process.exit(2);
  }
  console.log(`Results: ${run.out}`);
  // caffeinate: a Mac that goes to sleep halfway would spoil the times
  const r = spawnSync(
    "caffeinate",
    ["-i", "npm", "run", "test:integration", "--", "app-import-memory"],
    {
      stdio: "inherit",
      cwd: ROOT,
      env: {
        ...process.env,
        KINETIC_IMPORT_MEMORY: JSON.stringify(run),
        // the measurement has its own guard, and a second try would write over the first's result
        KINETIC_MIN_MEM_MB: "0",
        KINETIC_OOM_RERUN: "0",
      },
    },
  );
  console.log(`Results: ${run.out}`);
  process.exit(r.status ?? 1);
}

if (isMain(import.meta.url)) main();
