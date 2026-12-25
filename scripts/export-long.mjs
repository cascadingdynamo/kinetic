// Measures a whole long export in the real app: memory, editing beside it from the start to the
// saved file, and that file's frames, length and beats. The page, its workers and the render
// host run the files that ship (React's production code), with the test's own handles turned on.
// The main process doesn't: it runs the test's program (app-driver.ts), which draws the window
// off-screen, gets every painted frame as an image, collects after each 128 MB of them, and leaves
// out the MCP server and the command line. So the app's total isn't an installed app's.
// Mac only (memory is read with footprint).
// Never part of a check: the window test (apps/desktop/test/integration/app-export-long.test.ts)
// skips itself without this script's variable. No window is shown, no sound; about 4 minutes for a
// video of 10 minutes and 7 for one of 30.
// Usage: npm run measure:export-long [-- --minutes 10,30] [--out <file.json>]
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { isMain } from "./is-main.mjs";
import { stageBuildEnv } from "./package/stage.mjs";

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

/** What the window test runs with: its build is made as `npm run package` makes the app's. */
export function runEnv(run, env = process.env) {
  return {
    ...stageBuildEnv(env),
    KINETIC_EXPORT_LONG: JSON.stringify(run),
    KINETIC_OOM_RERUN: "0",
  };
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
      env: runEnv(run),
    },
  );
  process.exit(r.status ?? 1);
}

if (isMain(import.meta.url)) main();
