import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { build } from "esbuild";
import { afterAll, expect, it } from "vitest";

const run = promisify(execFile);
const entry = fileURLToPath(new URL("../../src/main/bundle-components.ts", import.meta.url));
const fixture = fileURLToPath(new URL("../fixtures/ok", import.meta.url));
const modules = fileURLToPath(new URL("../../../../node_modules", import.meta.url));
// Inside node_modules so the bundle can find esbuild by its package name.
const cache = join(modules, ".cache");
mkdirSync(cache, { recursive: true });
const tmp = mkdtempSync(join(cache, "kinetic-order-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

// esbuild captures ESBUILD_BINARY_PATH when it is first loaded. Loading bundle-components must
// not load esbuild, or the packaged app's binary path would be set too late to count. A plain
// node child process is used, because vitest and tsx load their own esbuild copy first.
it("esbuild picks up ESBUILD_BINARY_PATH set after bundle-components is loaded", async () => {
  const outfile = join(tmp, "bundle-components.cjs");
  await build({
    entryPoints: [entry],
    outfile,
    bundle: true,
    platform: "node",
    format: "cjs",
    external: ["esbuild", "electron"],
    logLevel: "silent",
  });
  const fake = "/nonexistent/kinetic-fake-esbuild";
  const script = `
    const m = require(${JSON.stringify(outfile)});
    process.env.ESBUILD_BINARY_PATH = ${JSON.stringify(fake)};
    m.bundleComponents(${JSON.stringify(fixture)});`;
  const env = { ...process.env };
  delete env.ESBUILD_BINARY_PATH;
  const { stderr } = await run(process.execPath, ["-e", script], { env });
  // esbuild warns about a configured path that does not exist, and names it: proof it was read.
  expect(stderr).toContain(`ESBUILD_BINARY_PATH=${fake}`);
}, 30_000);
