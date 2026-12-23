// Measures in the real app whether editing stays smooth while a video is exported: playing,
// scrubbing, dragging a clip and typing a value, by turns with and without an export. Never part
// of a check: the window test (apps/desktop/test/integration/app-export-smooth.test.ts) skips
// itself without this script's variable. Hidden windows; about four minutes a project.
// Usage: npm run measure:export-smooth [-- --project light|heavy] [--rounds 6] [--out <file.json>]
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { isMain } from "./is-main.mjs";

/** The run the arguments ask for; throws what is wrong with them. */
export function askedRun(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      project: { type: "string", default: "light" },
      rounds: { type: "string", default: "6" },
      out: { type: "string" },
    },
  });
  const rounds = Number(values.rounds);
  if (values.project !== "light" && values.project !== "heavy")
    throw new Error("--project is light or heavy");
  if (!Number.isInteger(rounds) || rounds < 1)
    throw new Error("--rounds is a whole number above 0");
  return { project: values.project, rounds, ...(values.out ? { out: resolve(values.out) } : {}) };
}

function main() {
  let run;
  try {
    run = askedRun(process.argv.slice(2));
  } catch (e) {
    console.error(`measure:export-smooth: ${e.message}`);
    process.exit(2);
  }
  const r = spawnSync("npm", ["run", "test:integration", "--", "app-export-smooth"], {
    stdio: "inherit",
    shell: process.platform === "win32",
    cwd: fileURLToPath(new URL("..", import.meta.url)),
    env: { ...process.env, KINETIC_EXPORT_SMOOTH: JSON.stringify(run), KINETIC_OOM_RERUN: "0" },
  });
  process.exit(r.status ?? 1);
}

if (isMain(import.meta.url)) main();
