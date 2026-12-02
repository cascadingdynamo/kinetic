// Runs the kit snapshot test through the integration runner (which supplies the virtual display).
// Usage: npm run kit:snapshots [-- --update]   (--update rewrites the baselines; the report still
// shows old against new). The env var is set through spawn options, never in the script string,
// so it works on Windows too.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// Usage: npm run kit:snapshots -- --compare <before> <after> [out.html]: a before/after/diff
// report between two baseline folders or two git refs ("." is the working tree); no app is run.
const argv = process.argv.slice(2);
if (argv[0] === "--compare") {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const tsx = join(root, "node_modules", "tsx", "dist", "cli.mjs");
  const r = spawnSync(
    process.execPath,
    [tsx, join(root, "apps/desktop/test/integration/snapshot-compare.ts"), ...argv.slice(1)],
    { stdio: "inherit" },
  );
  process.exit(r.status ?? 1);
}

const unknown = argv.filter((a) => a !== "--update");
if (unknown.length) {
  console.error(
    `kit:snapshots: unknown argument ${unknown.join(" ")}\nusage: npm run kit:snapshots [-- --update | -- --compare <before> <after> [out.html]]`,
  );
  process.exit(2);
}
const update = argv.includes("--update");
const r = spawnSync("npm", ["run", "test:integration", "--", "app-kit-snapshots"], {
  stdio: "inherit",
  shell: process.platform === "win32",
  env: { ...process.env, ...(update ? { UPDATE_KIT_SNAPSHOTS: "1" } : {}) },
});
process.exit(r.status ?? 1);
