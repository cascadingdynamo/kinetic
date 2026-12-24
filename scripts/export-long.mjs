// Measures a whole long export in the real app: memory, editing beside it from the start to the
// saved file, and that file's frames, length and beats. Mac only (memory is read with footprint).
// Never part of a check: the window test (apps/desktop/test/integration/app-export-long.test.ts)
// skips itself without this script's variable. Hidden windows, no sound; about 4 minutes for a
// video of 10 minutes and 7 for one of 30.
// Usage: npm run measure:export-long [-- --minutes 10,30] [--out <file.json>]
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { isMain } from "./is-main.mjs";

/** The run the arguments ask for; throws what is wrong with them. */
export function askedRun(argv) {
  const { values } = parseArgs({
    args: argv,
    options: { minutes: { type: "string", default: "10,30" }, out: { type: "string" } },
  });
  const minutes = values.minutes.split(",").map(Number);
  if (!minutes.every((n) => Number.isInteger(n) && n > 0))
    throw new Error("--minutes is a list of whole numbers above 0");
  return { minutes, ...(values.out ? { out: resolve(values.out) } : {}) };
}

function main() {
  let run;
  try {
    if (process.platform !== "darwin") throw new Error("only on a Mac");
    run = askedRun(process.argv.slice(2));
  } catch (e) {
    console.error(`measure:export-long: ${e.message}`);
    process.exit(2);
  }
  // caffeinate: a Mac that goes to sleep halfway would spoil the times
  const r = spawnSync(
    "caffeinate",
    ["-i", "npm", "run", "test:integration", "--", "app-export-long"],
    {
      stdio: "inherit",
      cwd: fileURLToPath(new URL("..", import.meta.url)),
      env: { ...process.env, KINETIC_EXPORT_LONG: JSON.stringify(run), KINETIC_OOM_RERUN: "0" },
    },
  );
  process.exit(r.status ?? 1);
}

if (isMain(import.meta.url)) main();
