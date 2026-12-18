import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";

const root = join(import.meta.dirname, "../..");

it.each(["test", "test:contract"])("installs Electron before %s starts workers", (script) => {
  const { scripts } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  expect(scripts[`pre${script}`]).toBe("npm run ensure:electron");
});

it("keeps even the first Electron download off the CLI's JSON output", () => {
  const dir = mkdtempSync(join(tmpdir(), "kinetic-ensure-electron-"));
  try {
    const electron = join(dir, "node_modules/electron");
    mkdirSync(electron, { recursive: true });
    copyFileSync(join(root, "scripts/ensure-electron.mjs"), join(dir, "ensure-electron.mjs"));
    // Use Electron's actual lazy loader with a local installer, so this never needs a download.
    copyFileSync(createRequire(import.meta.url).resolve("electron"), join(electron, "index.js"));
    writeFileSync(
      join(electron, "install.js"),
      `const fs = require("node:fs");
       console.log("Installing Electron");
       fs.mkdirSync(__dirname + "/dist");
       fs.writeFileSync(__dirname + "/dist/electron", "");
       fs.writeFileSync(__dirname + "/path.txt", "electron");`,
    );
    const run = spawnSync(process.execPath, ["ensure-electron.mjs"], {
      cwd: dir,
      encoding: "utf8",
      env: { ...process.env, ELECTRON_OVERRIDE_DIST_PATH: "" },
    });
    expect(run.status, run.stderr).toBe(0);
    expect(run.stderr).toContain("ensure:electron:");
    expect(run.stdout).toBe("");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
