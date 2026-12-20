// Electron 45 installs on first import. Run its installer once before test workers can race
// to extract the same files. It checks for an existing install before downloading anything.
// Calling it directly also keeps the lazy loader's banner out of the CLI's JSON output.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

if (!process.env.ELECTRON_OVERRIDE_DIST_PATH) {
  const installer = require.resolve("electron/install.js");
  execFileSync(process.execPath, [installer], { stdio: ["ignore", 2, 2] });
}

const binary = require("electron");
if (typeof binary !== "string" || !existsSync(binary)) {
  console.error("ensure:electron: Electron binary missing");
  process.exit(1);
}
console.error(`ensure:electron: ${binary}`);
