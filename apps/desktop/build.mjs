// Bundles the desktop app into dist/: main.cjs (Electron main), preload.cjs, host.js + host.html
// (hidden render host page), ui-preload.cjs, ui.js + ui.css + ui.html (the UI window), render-worker.js (module worker).
// Usage: node build.mjs [--driver <file.ts>]...  (each --driver adds a test-only main entry,
// dist/test-<file name>.cjs, e.g. driver.ts -> test-driver.cjs)
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = dirname(fileURLToPath(import.meta.url));
const dist = join(root, "dist");

function appVersion() {
  try {
    const tag = execFileSync("git", ["describe", "--tags", "--abbrev=0"], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    return tag.replace(/^v/, "") || "0.0.0-dev";
  } catch {
    return "0.0.0-dev";
  }
}

const define = { __APP_VERSION__: JSON.stringify(appVersion()) };

// CJS bundles have no import.meta; modules that use import.meta.url (createRequire) get the file URL.
const nodeCjs = {
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  external: ["electron", "esbuild"],
  sourcemap: "inline",
  logLevel: "warning",
  define: { ...define, "import.meta.url": "__kinetic_import_meta_url" },
  banner: {
    js: 'var __kinetic_import_meta_url = require("node:url").pathToFileURL(__filename).href;',
  },
};

const browser = {
  bundle: true,
  platform: "browser",
  target: "chrome140",
  sourcemap: "inline",
  logLevel: "warning",
  define,
};

const drivers = process.argv.flatMap((a, i) =>
  a === "--driver" && process.argv[i + 1] ? [process.argv[i + 1]] : [],
);

mkdirSync(dist, { recursive: true });
await Promise.all([
  build({
    ...nodeCjs,
    entryPoints: [join(root, "src/main/index.ts")],
    outfile: join(dist, "main.cjs"),
  }),
  // Sandboxed preload: may require only "electron", so no import.meta banner.
  build({
    ...nodeCjs,
    define,
    banner: {},
    entryPoints: [join(root, "src/host/preload.ts")],
    outfile: join(dist, "preload.cjs"),
  }),
  build({
    ...browser,
    format: "iife",
    entryPoints: [join(root, "src/host/host.ts")],
    outfile: join(dist, "host.js"),
  }),
  build({
    ...browser,
    format: "esm",
    entryPoints: [join(root, "src/worker/render-worker.ts")],
    outfile: join(dist, "render-worker.js"),
  }),
  build({
    ...nodeCjs,
    define,
    banner: {},
    entryPoints: [join(root, "src/ui/preload.ts")],
    outfile: join(dist, "ui-preload.cjs"),
  }),
  build({
    ...browser,
    format: "iife",
    jsx: "automatic",
    entryPoints: [join(root, "src/ui/main.tsx")],
    outfile: join(dist, "ui.js"),
  }),
  // The UI's look: tokens + kit styles in one sheet, served next to ui.js (CSP: style-src 'self').
  build({
    bundle: true,
    logLevel: "warning",
    target: "chrome140",
    entryPoints: [join(root, "src/ui/look/index.css")],
    outfile: join(dist, "ui.css"),
  }),
  ...drivers.map((driver) =>
    build({
      ...nodeCjs,
      entryPoints: [resolve(process.cwd(), driver)],
      outfile: join(dist, `test-${basename(driver).replace(/\.[^.]+$/, "")}.cjs`),
    }),
  ),
]);
copyFileSync(join(root, "src/ui/index.html"), join(dist, "ui.html"));
copyFileSync(join(root, "src/host/host.html"), join(dist, "host.html"));
