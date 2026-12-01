// Makes sure Electron's binary is present. npm may skip Electron's own postinstall (install-script
// policies, --ignore-scripts), leaving node_modules/electron without its dist folder.
// Runs before the integration tests: `npm run ensure:electron`.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

function binary() {
  try {
    const path = require("electron");
    return typeof path === "string" && existsSync(path) ? path : undefined;
  } catch {
    return undefined; // path.txt missing: the install never ran
  }
}

if (!binary()) {
  const installer = require.resolve("electron/install.js");
  console.log("ensure:electron: Electron binary missing, downloading it");
  execFileSync(process.execPath, [installer], { stdio: "inherit" });
  delete require.cache[require.resolve("electron")];
  if (!binary()) {
    console.error("ensure:electron: Electron is still missing after running its installer");
    process.exit(1);
  }
}
console.log(`ensure:electron: ${binary()}`);
