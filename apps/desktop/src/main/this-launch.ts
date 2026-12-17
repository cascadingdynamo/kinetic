/**
 * What this process was started for. index.ts imports it before anything else: the rest takes
 * longer to load, and on a Mac a command would be in the Dock until then.
 */
import { parseLaunch, userArgs } from "./launch-args.js";
import { runInBackground } from "./mac-background.js";

// Launched as `electron main.cjs <args>` the script path comes first; a packaged app has none.
export const args = userArgs(process.argv.slice(process.defaultApp ? 2 : 1));
export const launch = parseLaunch(args);

if (process.platform === "darwin" && launch.mode === "cli") runInBackground();
