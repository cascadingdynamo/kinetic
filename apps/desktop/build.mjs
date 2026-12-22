// Bundles the desktop app into dist/: main.cjs (Electron main), preload.cjs, host.js + host.html
// (hidden render host page), ui-preload.cjs, ui.js + ui.css + ui.html (the UI window), window.html
// (every extra window's empty page), render-worker.js and sound-worker.js (module workers),
// code-view.js (the code view, a module the page loads on first use), mcp-bridge.cjs (MCP's go-between on Windows),
// mediabunny-aac-encoder.worker.js (the sound encoder for computers without one, copied as it is),
// bundler-worker.cjs (the component bundler's process, which main starts with this executable as Node).
// Usage: node build.mjs [--driver <file.ts>]...  (each --driver adds a test-only main entry,
// dist/test-<file name>.cjs, e.g. driver.ts -> test-driver.cjs)
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { buildRefusal, IN_USE_EXIT } from "./bin/dist-use.mjs";
import { clearBuildStamp, writeBuildStamp } from "./bin/stale.mjs";
import { AAC_ADD_ON, BUNDLER_WORKER, browserNodeEnv, strictStrings } from "./build-defines.mjs";
import { copyLocales } from "./build-locales.mjs";

const root = dirname(fileURLToPath(import.meta.url));
const dist = join(root, "dist");

// KINETIC_VERSION wins: `npm run package` sets it to the version it builds, which in the release
// workflow is not tagged yet (GitHub tags it when the draft is published).
function appVersion() {
  if (process.env.KINETIC_VERSION) return process.env.KINETIC_VERSION;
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

const define = {
  __APP_VERSION__: JSON.stringify(appVersion()),
  __KINETIC_STRICT_STRINGS__: JSON.stringify(strictStrings(process.env)),
};

// CJS bundles have no import.meta; modules that use import.meta.url (createRequire) get the file URL.
const nodeCjs = {
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  external: ["electron"],
  sourcemap: "inline",
  logLevel: "warning",
  define: { ...define, "import.meta.url": "__kinetic_import_meta_url" },
  banner: {
    js: 'var __kinetic_import_meta_url = require("node:url").pathToFileURL(__filename).href;',
  },
};

// Not minified, packaged builds included: the UI's crash reports carry raw Error.stack, which
// Chromium does not map through the source map, so readable names and lines matter more than size.
const browser = {
  bundle: true,
  platform: "browser",
  target: "chrome140",
  sourcemap: "inline",
  logLevel: "warning",
  define: { ...define, "process.env.NODE_ENV": JSON.stringify(browserNodeEnv(process.env)) },
};

// Dockview ships its stylesheet only inside its UMD bundle (injected at run time). Our CSP and
// our look want it as a file: take the structural rules out of the pinned bundle and drop its
// themes (`.dockview-theme-*`); our own theme in src/ui/layout/layout.css sets every --dv-* var.
const require = createRequire(import.meta.url);
function dockviewStyles() {
  const umd = readFileSync(require.resolve("dockview-core/dist/dockview-core.js"), "utf8");
  const m = /s\.textContent = ("(?:[^"\\]|\\.)*");/.exec(umd);
  if (!m) throw new Error("build: Dockview's stylesheet was not found in dockview-core.js");
  const css = JSON.parse(m[1]);
  const rules = [];
  let depth = 0;
  let cur = "";
  for (const ch of css) {
    cur += ch;
    if (ch === "{") depth++;
    if (ch === "}" && --depth === 0) {
      rules.push(cur.trim());
      cur = "";
    }
  }
  const themed = (r) => /dockview-theme-|^:root|^\.dv-tab-group-color/.test(r.split("{")[0]);
  return rules.filter((r) => !themed(r)).join("\n");
}
const dockviewCss = {
  name: "dockview-css",
  setup(b) {
    b.onResolve({ filter: /^dockview-core\/styles\.css$/ }, (a) => ({
      path: a.path,
      namespace: "dv",
    }));
    b.onLoad({ filter: /.*/, namespace: "dv" }, () => ({
      contents: dockviewStyles(),
      loader: "css",
    }));
  },
};

const drivers = process.argv.flatMap((a, i) =>
  a === "--driver" && process.argv[i + 1] ? [process.argv[i + 1]] : [],
);

// Never under a running integration run's feet (bin/dist-use.mjs): its launches read this dist.
const refusal = buildRefusal(root);
if (refusal) {
  console.error(refusal);
  process.exit(IN_USE_EXIT);
}
mkdirSync(dist, { recursive: true });
// The stamp names the mode of a complete build (bin/stale.mjs): gone while building, written last.
clearBuildStamp(root);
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
    ...BUNDLER_WORKER.options,
    entryPoints: [join(root, BUNDLER_WORKER.entry)],
    outfile: join(dist, "bundler-worker.cjs"),
  }),
  build({
    ...browser,
    format: "iife",
    entryPoints: [join(root, "src/host/host.ts")],
    plugins: [AAC_ADD_ON.plugin],
    outfile: join(dist, "host.js"),
  }),
  build({
    ...browser,
    format: "esm",
    entryPoints: [join(root, "src/worker/render-worker.ts")],
    outfile: join(dist, "render-worker.js"),
  }),
  build({
    ...browser,
    format: "esm",
    entryPoints: [join(root, "src/worker/sound-worker.ts")],
    outfile: join(dist, "sound-worker.js"),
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
    plugins: [dockviewCss],
    outfile: join(dist, "ui.js"),
  }),
  // The shared code view (CodeMirror), its own module, loaded on first use (ui/code/load.ts):
  // start-up never pays for it. It imports only CodeMirror and its own folder (an arch rule), so
  // nothing in it is a second copy of the page's state.
  build({
    ...browser,
    format: "esm",
    entryPoints: [join(root, "src/ui/code/view/index.ts")],
    outfile: join(dist, "code-view.js"),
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
copyFileSync(join(root, "src/ui/window.html"), join(dist, "window.html"));
copyFileSync(join(root, "src/host/host.html"), join(dist, "host.html"));
copyFileSync(AAC_ADD_ON.worker(), join(dist, AAC_ADD_ON.file));
// The go-between for MCP on Windows: plain Node, started on its own (mcp-bridge.cjs).
copyFileSync(join(root, "src/main/mcp-bridge.cjs"), join(dist, "mcp-bridge.cjs"));
// The language files (English is built into the bundles): dist/locales, read by main (locales.ts).
copyLocales(join(root, "src/shared/strings/locales"), join(dist, "locales"));
writeBuildStamp(root, process.env);
